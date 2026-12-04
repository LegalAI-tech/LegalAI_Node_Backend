import { AgentChatResponse, UploadAndChatResponse, ChatResponse, TranslateResponse, DetectLanguageResponse, DocGenResponse, TemplateListResponse, TemplateSchemaResponse, TemplateDetailResponse, TemplateCriticalFieldsResponse, DocumentOwnerAssignment, DocumentOwnerAssignmentResult } from '../types/python-backend.types.js';
import { type PythonServiceClaims } from '../utils/jwt.utils.js';
declare module 'axios' {
    interface AxiosRequestConfig {
        serviceClaims?: PythonServiceClaims;
    }
}
/**
 * Who a document-touching call acts for. The Python backend only lets a
 * caller read documents uploaded under the same tenant.
 */
export declare const pythonCaller: {
    citizen: (userId: string) => PythonServiceClaims;
    lawyer: (lawyerId: string, matterId?: string) => PythonServiceClaims;
};
declare class PythonBackendService {
    private client;
    constructor();
    chat(prompt: string, history?: Array<{
        role: string;
        content: string;
    }>, summary?: string | null, options?: {
        input_language?: string;
        output_language?: string;
    }): Promise<ChatResponse>;
    agentChat(caller: PythonServiceClaims, message: string, sessionId?: string, documentId?: string, previousSummary?: string | null): Promise<AgentChatResponse>;
    agentUploadAndChat(caller: PythonServiceClaims, file: Buffer, fileName: string, initialMessage?: string, sessionId?: string, inputLanguage?: string, outputLanguage?: string, previousSummary?: string | null): Promise<UploadAndChatResponse>;
    lawyerAgentChat(caller: PythonServiceClaims, params: {
        query: string;
        sessionId?: string;
        documentId?: string;
        history?: Array<{
            role: string;
            content: string;
        }>;
        previousSummary?: string | null;
        matterId?: string;
        workspaceMemory?: Record<string, any>;
        conversationType?: string;
        inputLanguage?: string;
        outputLanguage?: string;
    }): Promise<AgentChatResponse>;
    /**
     * One-off backfill: record owners for documents uploaded before the Python
     * backend tracked ownership. Returns the document ID to store from now on.
     */
    deleteMatterUpload(caller: PythonServiceClaims, id: string): Promise<void>;
    assignDocumentOwners(documents: DocumentOwnerAssignment[]): Promise<DocumentOwnerAssignmentResult[]>;
    detectLanguage(text: string): Promise<DetectLanguageResponse>;
    listTemplates(): Promise<TemplateListResponse>;
    getTemplateSchema(templateName: string): Promise<TemplateSchemaResponse>;
    getTemplateInfo(templateName: string): Promise<TemplateDetailResponse>;
    getTemplateCriticalFields(templateName: string): Promise<TemplateCriticalFieldsResponse>;
    generateDocument(templateName: string, data: Record<string, any>): Promise<DocGenResponse>;
    translate(text: string, sourceLang?: string, targetLang?: string): Promise<TranslateResponse>;
}
declare const _default: PythonBackendService;
export default _default;
//# sourceMappingURL=python-backend.service.d.ts.map