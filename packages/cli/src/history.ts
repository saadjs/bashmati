import { bashInput, type Provider, type Session } from "@bashmati/core";

export type ChatDisplay = {
  onPrompt: (text: string) => void;
  onText: (text: string) => void;
  onThinking: (text: string) => void;
  onCommand: (text: string) => void;
  onOutput: (text: string, isError: boolean) => void;
};

export function replay<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
  display: ChatDisplay,
) {
  const commands = new Map<string, string>();
  for (const item of provider.history(session.messages)) {
    switch (item.kind) {
      case "prompt":
        display.onPrompt(item.text);
        break;
      case "text":
        display.onText(item.text);
        break;
      case "thinking":
        display.onThinking(item.text);
        break;
      case "call": {
        const input = bashInput.safeParse(item.call.input);
        commands.set(
          item.call.id,
          input.success ? input.data.command : "(invalid bash input)",
        );
        break;
      }
      case "result": {
        const command = commands.get(item.result.id);
        if (command !== undefined) {
          display.onCommand(command);
        }
        display.onOutput(item.result.output, item.result.isError);
        commands.delete(item.result.id);
        break;
      }
    }
  }
}
