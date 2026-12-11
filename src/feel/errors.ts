/** FEEL this engine does not support (yet): refused rather than evaluated differently. */
export class UnsupportedError extends Error {
  override readonly name = 'UnsupportedError';
}

/** The expression is not valid FEEL. */
export class FeelSyntaxError extends Error {
  override readonly name = 'FeelSyntaxError';
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}
