import { CUE_EMAIL, TEAM_GMAIL, emailAddress } from "./team-channels";
import { completedPacket, type Step } from "./project-plan";

type ThreadMessage = {
  id: string;
  at: string;
  from: string;
  sent: boolean;
  body: string;
  bodyAvailable: boolean;
};

export function projectMailReply(
  messages: ThreadMessage[],
  step: Step,
  recipient: string,
  requestId?: string,
) {
  const requestIndex = requestId ? messages.findIndex(({ id }) => id === requestId) : -1;
  const requestTime = step.started ? Date.parse(step.started) : Number.NaN;
  const afterRequest = requestIndex >= 0
    ? messages.slice(requestIndex + 1)
    : messages.filter(({ id, at }) => id !== requestId && Date.parse(at) > requestTime);
  let sawReply = false;
  for (const message of afterRequest) {
    const sender = emailAddress(message.from);
    const sharedRelay = recipient === CUE_EMAIL && step.role !== "Cue" && sender === TEAM_GMAIL;
    if (sender !== recipient && !sharedRelay) continue;
    if (message.sent && sender !== TEAM_GMAIL) continue;
    if (!message.sent || sender === recipient) sawReply = true;
    if (!message.bodyAvailable) continue;
    const result = completedPacket(message.body, step.id, step.role, sharedRelay || (Boolean(step.turnId) && sender === TEAM_GMAIL));
    if (result) return { sawReply: true, result, at: message.at, shared: sender === TEAM_GMAIL, messageId: message.id };
  }
  return { sawReply, result: undefined };
}

export function detachedMailReply(step: Step, recipient: string,
  threads: { threadId: string; messages: ThreadMessage[] }[]) {
  return threads.flatMap(thread => {
    const reply = projectMailReply(thread.messages, step, recipient);
    return reply.result && reply.at ? [{ ...thread, reply }] : [];
  }).sort((left, right) => Date.parse(left.reply.at!) - Date.parse(right.reply.at!))[0];
}
