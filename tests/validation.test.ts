import { describe, expect, it } from "vitest";
import { forgotPasswordSchema, loginSchema, registerSchema } from "@/lib/validation/auth";
import {
  appointmentSchema,
  customerSchema,
  memberSchema,
  quoteSchema,
  stockMovementSchema,
  workOrderSchema,
} from "@/lib/validation/operations";
import { toFieldErrors } from "@/lib/validation/form";
import { validatePasswordStrength } from "@/lib/auth/password";

const validRegister = {
  name: "Ana Demo",
  email: "ANA@Example.com",
  password: "SenhaForte123",
  passwordConfirm: "SenhaForte123",
  companyName: "Empresa Demo",
  businessType: "Barbearia",
  phone: "",
};

describe("registerSchema", () => {
  it("normaliza o e-mail para minúsculas", () => {
    const parsed = registerSchema.safeParse(validRegister);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.email).toBe("ana@example.com");
  });

  it("rejeita confirmação diferente", () => {
    const parsed = registerSchema.safeParse({ ...validRegister, passwordConfirm: "OutraSenha123" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(toFieldErrors(parsed.error.issues).passwordConfirm).toMatch(/não coincidem/i);
  });

  it("exige letras e números", () => {
    const parsed = registerSchema.safeParse({ ...validRegister, password: "somentesenha", passwordConfirm: "somentesenha" });
    expect(parsed.success).toBe(false);
  });

  it("rejeita senha curta", () => {
    const parsed = registerSchema.safeParse({ ...validRegister, password: "abc123", passwordConfirm: "abc123" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(toFieldErrors(parsed.error.issues).password).toMatch(/10 caracteres/);
  });
});

describe("loginSchema", () => {
  it("rejeita senha acima do limite antes de chegar ao scrypt", () => {
    const parsed = loginSchema.safeParse({ email: "ana@example.com", password: "a".repeat(201) });
    expect(parsed.success).toBe(false);
    expect(loginSchema.safeParse({ email: "ana@example.com", password: "a".repeat(200) }).success).toBe(true);
  });

  it("aceita e-mail e também identificador simples de administrador", () => {
    expect(loginSchema.safeParse({ email: "ana@example.com", password: "x" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "adm", password: "x" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "ADM", password: "x" })).toMatchObject({
      success: true,
      data: { email: "adm" },
    });
  });

  it("rejeita identificadores com espaços ou caracteres inválidos", () => {
    expect(loginSchema.safeParse({ email: "a b", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "adm!", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "", password: "x" }).success).toBe(false);
  });
});

describe("forgotPasswordSchema", () => {
  it("exige e-mail válido", () => {
    expect(forgotPasswordSchema.safeParse({ email: "nao-e-email" }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: "a@b.com" }).success).toBe(true);
  });
});

describe("validatePasswordStrength", () => {
  it("aprova senha com letras e números", () => {
    expect(validatePasswordStrength("Gestao360!x")).toBeNull();
  });

  it("recusa senha curta ou sem número", () => {
    expect(validatePasswordStrength("curta1")).not.toBeNull();
    expect(validatePasswordStrength("apenasletras")).not.toBeNull();
  });
});

describe("schemas operacionais", () => {
  it("cliente aceita telefone vazio", () => {
    expect(customerSchema.safeParse({ name: "Cliente Demo", phone: "" }).success).toBe(true);
  });

  it("cliente recusa nome muito curto", () => {
    expect(customerSchema.safeParse({ name: "A" }).success).toBe(false);
  });

  it("agendamento exige data e hora no formato esperado", () => {
    const base = { customerId: "c1", date: "2026-12-12", time: "09:30", durationMin: 40 };
    expect(appointmentSchema.safeParse(base).success).toBe(true);
    expect(appointmentSchema.safeParse({ ...base, date: "12/12/2026" }).success).toBe(false);
    expect(appointmentSchema.safeParse({ ...base, time: "9h" }).success).toBe(false);
    expect(appointmentSchema.safeParse({ ...base, durationMin: 2 }).success).toBe(false);
  });

  it("orçamento exige ao menos um item", () => {
    expect(quoteSchema.safeParse({ customerId: "c1", items: [] }).success).toBe(false);
    expect(
      quoteSchema.safeParse({
        customerId: "c1",
        items: [{ description: "Serviço", quantity: "1", unitPrice: "60,00" }],
      }).success,
    ).toBe(true);
  });

  it("orçamento recusa mais de 200 itens", () => {
    const items = Array.from({ length: 201 }, (_, index) => ({
      description: `Item ${index}`,
      quantity: "1",
      unitPrice: "10,00",
    }));
    expect(quoteSchema.safeParse({ customerId: "c1", items }).success).toBe(false);
    expect(quoteSchema.safeParse({ customerId: "c1", items: items.slice(0, 200) }).success).toBe(true);
  });

  it("movimentação exige motivo", () => {
    const base = { productId: "p1", type: "ENTRADA", quantity: "2" };
    expect(stockMovementSchema.safeParse(base).success).toBe(false);
    expect(stockMovementSchema.safeParse({ ...base, reason: "Compra" }).success).toBe(true);
  });

  it("ordem de serviço exige descrição mínima", () => {
    const base = { customerId: "c1", priority: "MEDIA" };
    expect(workOrderSchema.safeParse(base).success).toBe(false);
    expect(workOrderSchema.safeParse({ ...base, description: "Ajustar máquina" }).success).toBe(true);
  });

  it("equipe nunca aceita perfil PROPRIETARIO", () => {
    const base = {
      name: "Funcionário Demo",
      email: "equipe@example.com",
      password: "SenhaForte123",
      role: "PROPRIETARIO",
    };
    expect(memberSchema.safeParse(base).success).toBe(false);
    expect(memberSchema.safeParse({ ...base, role: "FUNCIONARIO" }).success).toBe(true);
  });
});

describe("toFieldErrors", () => {
  it("mantém apenas a primeira mensagem por campo", () => {
    const errors = toFieldErrors([
      { path: ["email"], message: "primeira" },
      { path: ["email"], message: "segunda" },
      { path: [], message: "geral" },
    ]);
    expect(errors.email).toBe("primeira");
    expect(errors.form).toBe("geral");
  });
});
