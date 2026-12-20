import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  storagePut,
  storageGetSignedUrl,
  isLocalStorageEnabled,
  storageReadLocal,
} from "./storage";
import { TRPCError } from "@trpc/server";

const HEADER = Buffer.from("YOPS1");
// Yaamur-Workspace local copy: the storage key comes ONLY from YAAMUR_STORAGE_SECRET,
// independent of every authentication/session secret. No fallback to MANUS_JWT_SECRET/JWT_SECRET.
function storageKey(): Buffer {
  const secret = process.env.YAAMUR_STORAGE_SECRET;
  if (!secret)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "تعذر الوصول إلى الملفات: مفتاح التخزين المستقل YAAMUR_STORAGE_SECRET غير مضبوط.",
    });
  if (
    secret === process.env.MANUS_JWT_SECRET ||
    secret === process.env.JWT_SECRET
  )
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "مفتاح التخزين يجب أن يكون مستقلًا عن أسرار المصادقة.",
    });
  return Buffer.from(
    hkdfSync(
      "sha256",
      secret,
      "yaamur-ops-storage-v1",
      "yaamur-ops:private-storage:AES-256-GCM:v1",
      32
    )
  );
}
export function encryptBytes(bytes: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", storageKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([HEADER, iv, cipher.getAuthTag(), body]);
}
export function decryptBytes(bytes: Buffer, context: string): Buffer {
  if (bytes.length < 33 || !bytes.subarray(0, 5).equals(HEADER))
    throw new Error("صيغة الملف المشفر غير صحيحة.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    storageKey(),
    bytes.subarray(5, 17)
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(17, 33));
  try {
    return Buffer.concat([
      decipher.update(bytes.subarray(33)),
      decipher.final(),
    ]);
  } catch {
    throw new Error(
      "فشل التحقق من سلامة الملف المشفر. لا يمكن تنزيل نسخة غير موثوقة."
    );
  }
}
export async function storePrivate(
  bytes: Buffer,
  context: string,
  folder = "files"
): Promise<string> {
  const ciphertext = encryptBytes(bytes, context);
  try {
    const stored = await storagePut(
      `yaamur-ops/private/${folder}/${context}.enc`,
      ciphertext,
      "application/octet-stream"
    );
    return stored.key;
  } catch (error) {
    console.error("[ops-storage] encrypted upload failed", error);
    throw new Error(
      "تعذر حفظ الملف المشفر في التخزين الدائم. لم يُسجل المرفق؛ تحقق من إعداد التخزين وأعد المحاولة."
    );
  }
}
export async function readPrivate(
  key: string,
  context: string,
  encrypted: boolean
): Promise<Buffer> {
  if (!key || !encrypted)
    throw new Error(
      "هذا المرفق غير مشفر؛ يلزم ترحيله إلى التخزين الخاص قبل إتاحته."
    );
  let ciphertext: Buffer;
  try {
    if (isLocalStorageEnabled()) {
      ciphertext = await storageReadLocal(key);
    } else {
      const signed = await storageGetSignedUrl(key);
      const response = await fetch(signed, {
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok)
        throw new Error(
          `تعذر استرجاع الملف من التخزين الدائم (${response.status}).`
        );
      ciphertext = Buffer.from(await response.arrayBuffer());
    }
  } catch (error) {
    console.error("[ops-storage] private retrieval failed", error);
    throw new Error(
      "تعذر الوصول إلى الملف في التخزين الدائم؛ لم يُكشف أي رابط تنزيل مباشر. أعد المحاولة أو تحقق من خدمة التخزين."
    );
  }
  return decryptBytes(ciphertext, context);
}
