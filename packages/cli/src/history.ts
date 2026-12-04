import { bashInput, type Provider, type Session } from "@bashmati/core";
import { display, print } from "./output.ts";

export function showHistory<Message>(
  provider: Provider<Message>,
  session: Session<Message>,
) {
  if (session.messages.length === 0) {
    return;
  }

  const commands = new Map<string, string>();
  let first = true;

  for (const item of provider.history(session.messages)) {
    switch (item.kind) {
      case "prompt":
        if (!first) {
          print("text", "\n\n");
        }

        first = false;
        print("note", `> ${item.text}\n`);
        break;
      case "text":
        display.onText(item.text);
        break;
      case "thinking":
        display.onThinking(item.text);
        break;
      case "call": {
        const input = bashInput.safeParse(item.call.input);

        if (input.success) {
          commands.set(item.call.id, input.data.command);
        }

        break;
      }
      case "result": {
        const command = commands.get(item.result.id);

        if (command !== undefined) {
          display.onCommand(command);
          display.onOutput(item.result.output);
        }

        break;
      }
    }
  }

  print("text", "\n");
}
