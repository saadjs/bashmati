export class PromptHistory {
  private readonly prompts: string[] = [];
  private at = 0;
  private parked = "";

  add(prompt: string) {
    this.prompts.push(prompt);
    this.at = this.prompts.length;
  }

  unpark() {
    this.parked = "";
  }

  step(back: boolean, draft: string): string {
    if (this.at === this.prompts.length) this.parked = draft;
    const next = this.at + (back ? -1 : 1);
    this.at = Math.max(0, Math.min(this.prompts.length, next));
    return this.prompts[this.at] ?? this.parked;
  }
}
