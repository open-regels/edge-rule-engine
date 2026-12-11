/** FEEL this engine does not support (yet): refused rather than evaluated differently. */
export class UnsupportedError extends Error {
  override readonly name = 'UnsupportedError';
}
