export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: string;
  /** Apenas em desenvolvimento, quando não há SMTP configurado. */
  devResetLink?: string;
};
