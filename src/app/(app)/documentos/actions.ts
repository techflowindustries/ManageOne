"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireModule } from "@/lib/auth/guards";
import { isManager } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { documentSchema } from "@/lib/validation/business";
import { toFieldErrors } from "@/lib/validation/form";
import { zonedDateTimeToUtc } from "@/lib/format";
import {
  ALLOWED_DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  isAllowedDocumentType,
  sanitizeDocumentFileName,
  validateDocumentContent,
} from "@/lib/document-files";
import type { ActionState } from "@/lib/action-state";

function revalidateDocuments() {
  revalidatePath("/documentos");
  revalidatePath("/painel");
}

export async function uploadDocumentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireModule("DOCUMENTOS");
  if (!isManager(session.membership.role)) {
    return { error: "Ação restrita a proprietário ou administrador." };
  }

  const parsed = documentSchema.safeParse({
    title: formData.get("title"),
    category: formData.get("category"),
    description: formData.get("description") ?? "",
    expiryDate: formData.get("expiryDate") ?? "",
  });
  if (!parsed.success) return { fieldErrors: toFieldErrors(parsed.error.issues) };

  const fileValue = formData.get("file");
  const file = fileValue && typeof fileValue === "object" ? (fileValue as File) : null;
  if (!file || typeof file.arrayBuffer !== "function" || !file.name) {
    return { fieldErrors: { file: "Selecione um arquivo." } };
  }
  if (file.size <= 0) {
    return { fieldErrors: { file: "O arquivo está vazio." } };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return { fieldErrors: { file: "Arquivo acima do limite de 10 MB." } };
  }

  const fileName = sanitizeDocumentFileName(file.name);
  const mimeType = String(file.type ?? "").toLowerCase();
  if (!isAllowedDocumentType(mimeType, fileName)) {
    const labels = Object.values(ALLOWED_DOCUMENT_TYPES)
      .map((entry) => entry.label)
      .join(", ");
    return { fieldErrors: { file: `Tipo de arquivo não permitido. Envie: ${labels}.` } };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength <= 0 || buffer.byteLength > MAX_DOCUMENT_BYTES) {
    return { fieldErrors: { file: "Não foi possível ler o arquivo." } };
  }

  // Validação do conteúdo real (magic bytes / estrutura OOXML), além de
  // extensão, MIME declarado e tamanho.
  const contentCheck = validateDocumentContent({ bytes: buffer, mimeType, fileName });
  if (!contentCheck.ok) {
    return {
      fieldErrors: {
        file: "O conteúdo do arquivo não corresponde ao tipo informado ou o arquivo está corrompido/inválido.",
      },
    };
  }

  const companyId = session.membership.companyId;
  const data = parsed.data;

  const document = await db.document.create({
    data: {
      companyId,
      title: data.title,
      category: data.category,
      description: data.description || null,
      fileName,
      mimeType,
      sizeBytes: buffer.byteLength,
      content: buffer,
      expiryDate: data.expiryDate ? zonedDateTimeToUtc(data.expiryDate, "23:59") : null,
      createdById: session.user.id,
    },
    select: { id: true },
  });

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "document.created",
    entity: "Document",
    entityId: document.id,
    metadata: { category: data.category, sizeBytes: buffer.byteLength },
  });

  revalidateDocuments();
  return { success: "Documento enviado." };
}

export async function deleteDocumentAction(formData: FormData): Promise<void> {
  const session = await requireModule("DOCUMENTOS");
  if (!isManager(session.membership.role)) return;

  const id = String(formData.get("id") ?? "");
  if (!id) return;
  const companyId = session.membership.companyId;

  const removed = await db.document.deleteMany({ where: { id, companyId } });
  if (removed.count !== 1) return;

  await audit({
    companyId,
    actorUserId: session.user.id,
    action: "document.deleted",
    entity: "Document",
    entityId: id,
  });
  revalidateDocuments();
}
