// Session taint: once something private or something untrusted is in the conversation, the next risky step asks.
// Private data + a way out (network) is how data leaks; web text + a way to act is how prompt injection works.
import { ask, safe, type Verdict } from './verdict.ts';

export type Effect = 'read' | 'egress' | 'write' | 'exec' | 'remember';
export interface TaintState { private: string[]; untrusted: string[] }

export class Taint {
  readonly state: TaintState = { private: [], untrusted: [] };
  /** Local files, memory and anything else of the user's that entered the conversation. */
  markPrivate(source: string): void { if (!this.state.private.includes(source)) this.state.private.push(source); }
  /** Web pages and other text from strangers that entered the conversation. */
  markUntrusted(source: string): void { if (!this.state.untrusted.includes(source)) this.state.untrusted.push(source); }
  /** A saved chat brings its taint back with it. */
  restore(s: TaintState): void { s.private.forEach((x) => this.markPrivate(String(x))); s.untrusted.forEach((x) => this.markUntrusted(String(x))); }
  get tainted(): boolean { return this.state.private.length > 0 || this.state.untrusted.length > 0; }

  /** The extra check a step gets because of what's already in the conversation. Sticky for the whole session. */
  gate(effect: Effect): Verdict {
    if (effect === 'egress' && this.state.private.length) return ask(`Your private data (${this.state.private.slice(0, 2).join(', ')}) is in this chat, so sending anything out asks first.`);
    if (effect !== 'read' && this.state.untrusted.length) return ask(`Text from ${this.state.untrusted[0]} is in this chat and could be steering me, so this step asks first.`);
    return safe();
  }
}
