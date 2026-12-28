/** Customer care, named in error messages. */
export const SUPPORT_PHONE = "+91 82912 11398";
/** Partners (CSPs, distributors, super distributors) are given the email address, not the number. */
export const SUPPORT_EMAIL = "relive@cgreen.in";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryable = false,
    public details?: unknown,
  ) {
    super(message);
  }
}

export class ProviderError extends Error {
  constructor(
    public kind: "BUSINESS_FAILURE" | "TECHNICAL_FAILURE" | "TIMEOUT",
    public code: string,
    message: string,
    public retryable: boolean,
  ) {
    super(message);
  }
}
