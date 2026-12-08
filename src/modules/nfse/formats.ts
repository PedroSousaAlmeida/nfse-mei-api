/**
 * Formatos de identificação no leiaute nacional da NFS-e. Desde a NT 009/2026 os
 * campos de CNPJ são texto: CNPJ alfanumérico (IN RFB 2.229/2024) tem 12
 * caracteres A-Z/0-9 + 2 dígitos verificadores, e a chave de acesso (que leva o
 * CNPJ do emitente) passa a poder ter letras.
 */
export const CPF_FORMAT = /^\d{11}$/
export const CNPJ_FORMAT = /^[0-9A-Z]{12}\d{2}$/
export const CHAVE_ACESSO_FORMAT = /^[0-9A-Z]{50}$/
