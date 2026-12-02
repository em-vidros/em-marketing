// Roda antes de test/setup.ts, cujos imports já montam clientes da OpenAI.
// O SDK lê estas variáveis sozinho: herdadas do shell, mandam o teste para outra URL ou gastam a chave real.
for (const nome of ["OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) delete process.env[nome];
// Há telas que só checam se existe chave; a falsa responde 401 se algum teste escapar da OpenAI falsa.
process.env.OPENAI_API_KEY = "sk-teste-nunca-chega-na-openai";
