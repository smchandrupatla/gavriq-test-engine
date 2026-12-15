export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode: number,
    readonly fields: Record<string, string> = {},
    /** Additional top-level response keys required by a route-specific API contract. */
    readonly responseExtensions: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const errors = {
  validation(message: string, fields: Record<string, string> = {}) {
    return new AppError(message, "validation_failed", 422, fields);
  },
  unauthorized(message = "Invalid credentials") {
    return new AppError(message, "unauthorized", 401);
  },
  forbidden(message = "Forbidden") {
    return new AppError(message, "forbidden", 403);
  },
  notFound(message = "Not found") {
    return new AppError(message, "not_found", 404);
  },
  conflict(message: string) {
    return new AppError(message, "conflict", 409);
  },
  /** A request body over the size limit for this deployment (the stable code payload_too_large, 413). */
  payloadTooLarge(message = "Request body is too large") {
    return new AppError(message, "payload_too_large", 413);
  },
  precondition(message = "If-Match does not match the current resource version") {
    return new AppError(message, "precondition_failed", 412);
  },
  tooMany(message = "Too many generation requests", fields: Record<string, string> = {}) {
    return new AppError(message, "rate_limited", 429, fields);
  },
  unsupportedMediaType(message = "Content-Type must be application/json") {
    return new AppError(message, "unsupported_media_type", 415);
  },
  unavailable(message = "Upstream service unavailable", fields: Record<string, string> = {}) {
    return new AppError(message, "provider_unavailable", 502, fields);
  },
  /** The service cannot answer right now (a database or policy read failed); the caller may retry. */
  serviceUnavailable(message = "Service temporarily unavailable", fields: Record<string, string> = {}) {
    return new AppError(message, "service_unavailable", 503, fields);
  },
  demoForbidden(classification: string) {
    return new AppError(
      `ALLOW_DEMO_IDENTITIES=true is forbidden when ENVIRONMENT_CLASSIFICATION is ${classification}`,
      "demo_identities_forbidden",
      500
    );
  },
};

/** Stable public error codes. Prefer these over ad-hoc strings. See docs/api/ERROR-CODES.md */
export const STABLE_ERROR_CODES = {
  validation_failed: { status: 422, description: "Request failed input validation" },
  unauthorized: { status: 401, description: "Authentication required or credentials invalid" },
  forbidden: { status: 403, description: "Authenticated but not permitted" },
  not_found: { status: 404, description: "Resource does not exist" },
  conflict: { status: 409, description: "Request conflicts with current state" },
  precondition_failed: { status: 412, description: "Optimistic concurrency check failed" },
  payload_too_large: { status: 413, description: "Request body or event is over the size limit for this route" },
  invalid_json: { status: 400, description: "The request body is not valid JSON" },
  rate_limited: { status: 429, description: "Too many requests" },
  unsupported_media_type: { status: 415, description: "Content-Type is not application/json" },
  provider_unavailable: { status: 502, description: "Upstream dependency unavailable" },
  service_unavailable: { status: 503, description: "Service cannot answer right now; retry" },
  demo_identities_forbidden: { status: 500, description: "Configuration error with demo identities" },
  internal: { status: 500, description: "Unexpected server error" },
} as const;
