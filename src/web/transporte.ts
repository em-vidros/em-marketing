import { DefaultChatTransport } from "ai";
import type { EscolhaDoBot } from "./escolhaDoBot";
import type { Mensagem } from "./tipos";

/**
 * O transporte do useChat: manda o bot da escolha e a trava no mesmo envio. Mora fora de escolhaDoBot.ts porque o
 * Shell usa a escolha, e o pacote "ai" só deve baixar com a tela de conversa.
 */
export function criarTransporte(escolha: EscolhaDoBot) {
  return new DefaultChatTransport<Mensagem>({
    api: "/api/chat",
    // O servidor guarda o histórico e só lê a última mensagem.
    prepareSendMessagesRequest: ({ id, messages, trigger, messageId }) => {
      escolha.travar();
      return { body: { id, botId: escolha.ler(), trigger, messageId, messages: messages.slice(-1) } };
    },
  });
}
