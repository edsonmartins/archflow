-- Conversa ligada a um fluxo: cada fala do usuário executa o fluxo e a saída dele volta como resposta.
-- Nula na conversa sem fluxo, que continua respondendo pelo agente (LLM) como antes.
-- Uma coluna, e não uma chave em metadata: o vínculo decide quem responde à conversa.

ALTER TABLE conversations ADD COLUMN workflow_id VARCHAR(128);
