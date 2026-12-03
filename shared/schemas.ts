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

export const EditorTypeSchema = z.enum(['markdown', 'tldraw', 'drawio']);
export type EditorType = z.infer<typeof EditorTypeSchema>;
