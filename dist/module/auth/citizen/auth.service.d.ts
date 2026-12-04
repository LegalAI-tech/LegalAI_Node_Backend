declare class AuthService {
    register(email: string, password: string, name: string, challengeId?: string, code?: string): Promise<{
        user: {
            id: string;
            email: string;
            name: string | null;
            avatar: string | null;
        };
        accessToken: string;
        refreshToken: string;
    } | {
        challengeId: `${string}-${string}-${string}-${string}-${string}`;
    }>;
    private completeRegistration;
    login(email: string, password: string): Promise<{
        user: {
            id: string;
            email: string;
            name: string | null;
            avatar: string | null;
        };
        accessToken: string;
        refreshToken: string;
    }>;
    refreshToken(refreshToken: string): Promise<{
        accessToken: string;
        refreshToken: string;
    }>;
    logout(userId: string, sessionId: string, allDevices?: boolean): Promise<void>;
    startSession(userId: string): Promise<{
        accessToken: string;
        refreshToken: string;
    }>;
}
declare const _default: AuthService;
export default _default;
//# sourceMappingURL=auth.service.d.ts.map