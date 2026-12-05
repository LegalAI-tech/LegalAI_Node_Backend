import { AsyncLocalStorage } from 'node:async_hooks';
export const REQUEST_ID_HEADER = 'X-Request-Id';
// Carries per-request values through async calls without threading them
// through every function, e.g. so logs and calls to the Python backend
// can include the request ID.
export const requestContext = new AsyncLocalStorage();
export function getRequestId() {
    return requestContext.getStore()?.requestId;
}
//# sourceMappingURL=request-context.js.map