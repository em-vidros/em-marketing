// Roda antes de test/setup.ts, cujos imports já montam clientes da OpenAI.
// O SDK lê estas variáveis sozinho: herdadas do shell, mandam o teste para outra URL ou gastam a chave real.
for (const nome of ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) delete process.env[nome];
