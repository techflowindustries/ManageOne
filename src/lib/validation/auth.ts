import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
  // Limite máximo evita que payloads gigantes cheguem ao scrypt (custo de CPU/memória).
  password: z.string().min(1, "Informe sua senha.").max(200, "Senha inválida."),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(3, "Informe seu nome completo.").max(120),
    email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
    password: z.string().min(10, "A senha deve ter pelo menos 10 caracteres.").max(200),
    passwordConfirm: z.string(),
    companyName: z.string().trim().min(2, "Informe o nome da empresa.").max(120),
    businessType: z.string().trim().min(2, "Selecione o tipo de negócio.").max(80),
    phone: z.string().trim().max(30).optional().or(z.literal("")),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "As senhas não coincidem.",
  })
  .refine((data) => /[a-zA-Z]/.test(data.password) && /[0-9]/.test(data.password), {
    path: ["password"],
    message: "A senha deve combinar letras e números.",
  });

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().min(10),
    password: z.string().min(10, "A senha deve ter pelo menos 10 caracteres.").max(200),
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "As senhas não coincidem.",
  })
  .refine((data) => /[a-zA-Z]/.test(data.password) && /[0-9]/.test(data.password), {
    path: ["password"],
    message: "A senha deve combinar letras e números.",
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe a senha atual.").max(200, "Senha inválida."),
    password: z.string().min(10, "A nova senha deve ter pelo menos 10 caracteres.").max(200),
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "As senhas não coincidem.",
  })
  .refine((data) => /[a-zA-Z]/.test(data.password) && /[0-9]/.test(data.password), {
    path: ["password"],
    message: "A senha deve combinar letras e números.",
  });

export const businessTypes = [
  "Barbearia",
  "Salão de beleza",
  "Oficina mecânica",
  "Loja / comércio",
  "Prestador de serviços",
  "Clínica / consultório",
  "Pet shop",
  "Restaurante / alimentação",
  "Estúdio / academia",
  "Outro",
] as const;
