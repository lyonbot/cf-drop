import { z } from 'zod';

export const ADMIN_CSRF_HEADER = 'X-Requested-With';
export const ADMIN_CSRF_VALUE = 'cf-drop';
export const SESSION_COOKIE_NAME = 'cf_drop_session';
export const DEFAULT_USER_ID = 'admin';

export const AnonQuotaConfigSchema = z.object({
  enabled: z.boolean(),
  epoch: z.number().int().nonnegative(),
  limitBytes: z.number().int().nonnegative(),
  usedBytes: z.number().int().nonnegative(),
  reservedBytes: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative().nullable(),
});
export type AnonQuotaConfig = z.infer<typeof AnonQuotaConfigSchema>;

export const PublicConfigSchema = z.object({
  authenticated: z.boolean(),
  anonUpload: z.object({
    enabled: z.boolean(),
    canSubmit: z.boolean(),
  }),
  anonPipe: z.object({
    enabled: z.boolean(),
    canCreate: z.boolean(),
  }),
});
export type PublicConfig = z.infer<typeof PublicConfigSchema>;

export const LoginRequestSchema = z.object({
  password: z.string().min(1),
});

export const UpdateAnonSettingSchema = z.object({
  enabled: z.boolean(),
  limitBytes: z.number().int().nonnegative().optional(),
  durationMinutes: z.number().int().nonnegative().nullable().optional(),
  resetUsage: z.boolean().optional(),
});
export type UpdateAnonSettingInput = z.infer<typeof UpdateAnonSettingSchema>;

export const AdminSettingsUpdateSchema = z.object({
  anonUpload: UpdateAnonSettingSchema.optional(),
  anonPipe: UpdateAnonSettingSchema.optional(),
});

export const AdminSettingsResponseSchema = z.object({
  anonUpload: AnonQuotaConfigSchema,
  anonPipe: AnonQuotaConfigSchema,
});
export type AdminSettingsResponse = z.infer<typeof AdminSettingsResponseSchema>;

export const EditorTypeSchema = z.enum(['markdown', 'excalidraw', 'drawio']);
export type EditorType = z.infer<typeof EditorTypeSchema>;

export const UploadInitFileSchema = z.object({
  relativePath: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string().optional(),
});

export const UploadInitRequestSchema = z.object({
  note: z.string().max(10000).optional(),
  isPublic: z.boolean().optional(),
  files: z.array(UploadInitFileSchema).min(1).max(2000),
});

export const UploadCompletePartSchema = z.object({
  partNumber: z.number().int().positive(),
  etag: z.string().min(1),
});

export const UploadCompleteFileSchema = z.object({
  fileId: z.string().min(1),
  parts: z.array(UploadCompletePartSchema),
});

export const UploadCompleteRequestSchema = z.object({
  recordId: z.string().min(1),
  uploadToken: z.string().optional(),
  files: z.array(UploadCompleteFileSchema),
});

export const UploadAbortRequestSchema = z.object({
  recordId: z.string().min(1),
  uploadToken: z.string().optional(),
});

export const UploadTextRequestSchema = z.object({
  text: z.string().min(1),
  filename: z.string().max(255).optional(),
  note: z.string().max(10000).optional(),
  isPublic: z.boolean().optional(),
});

export const RecordPatchSchema = z.object({
  isPublic: z.boolean().optional(),
  note: z.string().max(10000).optional(),
});

export const BatchDeleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

export const CreatePipeRequestSchema = z.object({
  id: z.string().max(64).optional(),
});

export const CreateLiveRequestSchema = z.object({
  fileItemId: z.string().min(1),
  editorType: EditorTypeSchema,
  password: z.string().max(128).optional(),
});

export const LiveTicketRequestSchema = z.object({
  password: z.string().optional(),
  nickname: z.string().max(40).optional(),
});

export const ReconcileRequestSchema = z.object({
  mode: z.enum(['scan', 'cleanup']),
  keys: z.array(z.string().min(1)).max(1000).optional(),
});
