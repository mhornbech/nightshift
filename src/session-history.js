// Preserve native tool evidence without forwarding provider payloads or an
// unbounded transcript. Newest messages get first claim on the text budget.
export function supervisorHistory(messages){
 let remaining=24000;
 const take=(value,limit)=>{
  const text=typeof value==='string'?value:JSON.stringify(value??'');
  const length=Math.min(limit,remaining);
  remaining-=Math.min(text.length,length);
  return text.length>length?text.slice(0,length)+' [truncated]':text;
 };
 return messages.slice(-12).reverse().map(message=>{
  const parts=message.parts??message.content??[];
  const tools=parts.filter(part=>part.type==='tool').slice(-6).reverse().map(part=>{
   const state=part.state??{};
   return {name:part.name??part.tool,status:state.status,
    exitCode:state.metadata?.exit??state.metadata?.exitCode??null,
    input:take(state.input??part.input,1600),
    output:take(state.output??state.content?.filter(part=>part.type==='text').map(part=>part.text).join('\n')??'',3000),
    ...(state.error?{error:take(state.error,1000)}:{})};
  }).reverse();
  return {id:message.info?.id??message.id,role:message.info?.role??message.type,
   text:take(message.text??parts.filter(part=>part.type==='text').map(part=>part.text).join('\n'),2500),
   ...(tools.length?{tools}:{})};
 }).reverse();
}
