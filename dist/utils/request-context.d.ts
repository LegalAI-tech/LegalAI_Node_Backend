import { AsyncLocalStorage } from 'node:async_hooks';
export declare const REQUEST_ID_HEADER = "X-Request-Id";
interface RequestContext {
    requestId: string;
}
export declare const requestContext: AsyncLocalStorage<RequestContext>;
export declare function getRequestId(): string | undefined;
export {};
//# sourceMappingURL=request-context.d.ts.map