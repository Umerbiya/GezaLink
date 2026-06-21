import * as crypto from 'crypto';

/**
 * STREAM-BASED CRYPTOGRAPHIC SHA-256 HASHING
 * Generates a standard hex-encoded SHA-256 checksum string for the given file buffer.
 * Processes the buffer efficiently natively in Node.js C++ bindings.
 *
 * This function is DB-free — it performs pure cryptographic computation.
 * The collision check against the verification ledger lives in the app layer.
 *
 * @param fileBuffer The raw binary buffer of the uploaded document
 * @returns Promise resolving to the hex-encoded SHA-256 hash
 */
export async function generateFileChecksum(fileBuffer: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const hash = crypto.createHash('sha256');
      hash.update(fileBuffer);
      resolve(hash.digest('hex'));
    } catch (error) {
      reject(error);
    }
  });
}
