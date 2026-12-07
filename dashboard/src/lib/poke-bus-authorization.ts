import {busMaySend,busWireMessage,readBus} from './agent-message-bus';
export function authorizePokeBus(dir:string,input:{id:string;sessionId:string;projectId:string;prompt:string}) {
  const state=readBus(dir),session=state.sessions.find(s=>s.id===input.sessionId&&s.projectId===input.projectId);
  const message=state.messages.find(m=>m.id===input.id&&m.sessionId===session?.id&&m.projectId===input.projectId);
  return Boolean(session&&message&&message.to==='Poke'&&message.connector==='api-mcp'&&
    busMaySend(dir,'bus:'+session.id,message.id)&&busWireMessage(message,session)===input.prompt);
}
