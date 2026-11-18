const byId=id=>document.getElementById(id);
let currentData;
let selectedTaskId=null;
let draggedTaskId=null;
let newTaskDraft=null;
const sessionTitles=new Map();
const projectSessions=new Map();
const projectModels=new Map();
let defaultModels=null;
let savingDefaultModel=false;
const modelKey=model=>JSON.stringify({id:model.id,providerID:model.providerID});
const sortedModels=models=>[...models].sort((a,b)=>a.providerID.localeCompare(b.providerID,'da',{numeric:true,sensitivity:'base'})||(a.name??a.id).localeCompare(b.name??b.id,'da',{numeric:true,sensitivity:'base'})||a.id.localeCompare(b.id));

const taskDrafts=new Map();
const taskStatusLabels={
 pending:'Afventer',
 running:'Arbejder',
 waiting_for_session:'Venter på session',
 accepted:'Accepteret',
 blocked:'Blokeret',
 budget_exhausted:'Tidsbudget opbrugt',
 needs_human_review:'Kræver gennemgang'
};
const activityLabels={
 run_started:'Arbejdsrunde startet',
 task_started:'Arbejdet startet',
 task_edited:'Opgave opdateret',
 task_restarted:'Opgave genstartet',
 worker_complete:'Udviklerarbejde afsluttet',
 review:'Supervisorens gennemgang',
 session_busy:'Venter på OpenCode-session',
 session_idle:'OpenCode-session klar',
 recovery:'Forsøg på at genoptage arbejdet',
 run_stopped:'Arbejdsrunde stoppet',
 task_saved:'Opgave gemt',
 task_deleted:'Opgave slettet',
 error:'Fejl',
 run_finished:'Arbejdsrunde afsluttet',
 run_failed:'Arbejdsrunde fejlede',
 handover_requested:'Overleveringsrapport sendt til supervisoren',
 handover_created:'Overleveringsrapport klar i supervisorens session',
 handover_error:'Overleveringsrapport kunne ikke oprettes'
};

function element(tag,className,text){
 const node=document.createElement(tag);
 if(className)node.className=className;
 if(text!==undefined)node.textContent=text;
 return node;
}

function taskIdForTitle(title){
 const base=title.trim().toLocaleLowerCase()
  .replaceAll('æ','ae').replaceAll('ø','oe').replaceAll('å','aa')
  .normalize('NFD').replace(/\p{Diacritic}/gu,'')
  .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,64).replace(/-$/,'')||'task';
 const used=new Set(currentData.config.tasks.map(task=>task.id));
 if(!used.has(base))return base;
 for(let suffix=2;;suffix++){
  const ending=`-${suffix}`;
  const candidate=`${base.slice(0,64-ending.length).replace(/-$/,'')}${ending}`;
  if(!used.has(candidate))return candidate;
 }
}

function showNotice(message,error=false){
 const notice=byId('notice');
 notice.textContent=message;
 notice.classList.toggle('error',error);
 notice.hidden=false;
 clearTimeout(showNotice.timer);
 showNotice.timer=setTimeout(()=>{notice.hidden=true;},5000);
}

async function post(path,body={}){
 const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const data=await response.json();
 if(!response.ok)throw Error(data.error??'Handlingen fejlede');
 return data;
}

function shellQuote(value){
 return "'"+String(value).replaceAll("'","'\"'\"'")+"'";
}

async function copySessionCommand(entry){
 if(!entry?.session)return;
 const command=`opencode --session ${shellQuote(entry.session)} ${shellQuote(entry.directory)}`;
 try{
  await navigator.clipboard.writeText(command);
  showNotice('OpenCode-kommando kopieret. Indsæt den i terminalen.');
 }catch{
  window.prompt('Kopiér kommandoen til terminalen:',command);
 }
}

function sessionCopyButton(entry){
 const button=element('button','button button-quiet');
 const icon=element('span','','>_');
 icon.setAttribute('aria-hidden','true');
 button.append(icon);
 button.type='button';
 button.disabled=!entry.session;
 button.title=entry.session?'Kopiér kommando til denne OpenCode-session':'Sessionen oprettes ved arbejdsstart';
 button.setAttribute('aria-label',button.title);
 button.addEventListener('click',event=>{
  event.stopPropagation();
  void copySessionCommand(entry);
 });
 return button;
}

function renderTasks(data,refreshDetails=false){
 const container=byId('tasks');
 container.replaceChildren();
 const details=byId('task-details');
 const tasks=data.config.tasks;
 byId('add-task').disabled=false;
 const orderedTasks=[...tasks].sort((a,b)=>(a.priority??100)-(b.priority??100));
 if(newTaskDraft)orderedTasks.push({...newTaskDraft,...taskDrafts.get(newTaskDraft.id),isDraft:true});
 byId('task-count').textContent=`${orderedTasks.length} ${orderedTasks.length===1?'opgave':'opgaver'}`;
 if(!orderedTasks.length){
  selectedTaskId=null;
  container.append(element('div','empty','Ingen opgaver endnu.'));
  details.replaceChildren();
  details.append(element('div','empty','Vælg eller opret en opgave.'));
  return;
 }
 if(!orderedTasks.some(task=>task.id===selectedTaskId))selectedTaskId=orderedTasks[0].id;
 const isBusy=data.runtime.running||data.runtime.starting;
 for(const [index,task] of orderedTasks.entries()){
  const state=data.state.tasks?.[task.id]??{};
  const taskTitle=task.title||(task.isDraft?'Ny opgave':task.id);
  const card=element('article',task.isDraft?'task-card new-task':'task-card');
  card.dataset.taskId=task.id;
  card.tabIndex=0;
  card.setAttribute('aria-label',`Vælg opgave ${taskTitle}`);
  card.classList.toggle('selected',task.id===selectedTaskId);
  card.addEventListener('click',()=>selectTask(task.id));
  card.addEventListener('keydown',event=>{
   if(event.target===card&&(event.key==='Enter'||event.key===' ')){event.preventDefault();selectTask(task.id);}
  });
  const top=element('div','task-top');
  const leading=element('div','task-leading');
  card.draggable=!task.isDraft;
  card.title='Træk for at ændre rækkefølge. Brug Alt + piletaster med tastaturet.';
  card.addEventListener('keydown',event=>{
   if(event.target!==card||!card.draggable||!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
   event.preventDefault();
   const destination=orderedTasks[index+(event.key==='ArrowUp'?-1:1)];
   if(destination&&!destination.isDraft)void reorderTasks(task.id,destination.id,event.key==='ArrowDown');
  });
  card.addEventListener('dragstart',event=>{
   if(!card.draggable||event.target.closest('button')){event.preventDefault();return;}
   draggedTaskId=task.id;
   event.dataTransfer.setData('text/plain',task.id);
   event.dataTransfer.effectAllowed='move';
   card.classList.add('dragging');
  });
  card.addEventListener('dragend',()=>{
   draggedTaskId=null;
   card.classList.remove('dragging');
   container.querySelectorAll('.drop-target').forEach(node=>node.classList.remove('drop-target'));
  });
  const sessionButton=sessionCopyButton(task);
  sessionButton.addEventListener('mousedown',event=>event.stopPropagation());
  sessionButton.addEventListener('dragstart',event=>{event.preventDefault();event.stopPropagation();});
  leading.append(sessionButton,element('span','task-title',taskTitle));
  top.append(leading);
  card.addEventListener('dragover',event=>{if(draggedTaskId){event.preventDefault();event.dataTransfer.dropEffect='move';}});
  card.addEventListener('dragenter',()=>{if(draggedTaskId)card.classList.add('drop-target');});
  card.addEventListener('dragleave',event=>{if(!card.contains(event.relatedTarget))card.classList.remove('drop-target');});
  card.addEventListener('drop',event=>{
   event.preventDefault();
   card.classList.remove('drop-target');
   const from=event.dataTransfer.getData('text/plain')||draggedTaskId;
   draggedTaskId=null;
   card.classList.remove('dragging');
   const after=event.clientY>card.getBoundingClientRect().top+card.offsetHeight/2;
   if(!task.isDraft&&from&&from!==task.id)void reorderTasks(from,task.id,after);
  });
  const status=task.isDraft?'pending':state.status??'pending';
  card.append(top,element('span',`badge ${status}`,task.isDraft?'Ikke gemt':taskStatusLabels[status]??'Ukendt status'),element('p','task-goal',task.goal|| (task.isDraft?'Udfyld titel og beskrivelse i panelet.':'')));
  const sessionTitle=task.session?sessionTitles.get(`${task.directory}\n${task.session}`):null;
  const projectPath=task.projectPath??data.projects.find(project=>project.directory===task.directory)?.relativePath??task.directory;
  card.append(element('span','task-project',projectPath));
  if(task.session)card.append(element('span','task-session',sessionTitle??'OpenCode-session'));
  const dirty=element('span','badge unsaved','Ikke-gemte ændringer');
  dirty.dataset.unsaved=task.id;dirty.hidden=!task.isDraft&&!taskDrafts.has(task.id);card.append(dirty);
  container.append(card);
 }
 renderTaskDetails(orderedTasks.find(task=>task.id===selectedTaskId),data,refreshDetails);
}

function selectTask(id){
 selectedTaskId=id;
 renderTasks(currentData);
}

function syncTaskRestartButton(form,task,data){
 const actions=form.querySelector('.details-actions');
 const state=data.state.tasks?.[task.id]??{};
 let button=actions.querySelector('[data-task-restart]');
 const shouldShow=!task.isDraft&&state.status&&state.status!=='pending';
 if(shouldShow&&!button){
  button=element('button','button button-secondary','Genstart');
  button.type='button';
  button.dataset.taskRestart=task.id;
  button.addEventListener('click',()=>void restartTask(task.id,button));
  actions.insertBefore(button,actions.querySelector('button:not([data-task-restart]):last-child')??null);
 }
 if(!shouldShow&&button){
  button.remove();
  return;
 }
 if(button){
  button.disabled=Boolean(data.runtime.starting||data.runtime.stopping||taskDrafts.has(task.id)||button.dataset.pending);
  button.title=taskDrafts.has(task.id)?'Gem ændringerne før genstart':'';
 }
}

function renderTaskDetails(task,data,refreshDetails=false){
 const panel=byId('task-details');
 const existingForm=panel.querySelector('form[data-task-form]');
 if(existingForm?.dataset.taskForm===task?.id&&(!refreshDetails||taskDrafts.has(task?.id))){
  syncTaskRestartButton(existingForm,task,data);
  return;
 }
 panel.replaceChildren();
 if(!task){panel.append(element('div','empty','Vælg en opgave.'));return;}
 const isNew=Boolean(task.isDraft);
 const draft=taskDrafts.get(task.id)??task;
 const form=element('form','details-form');
 form.dataset.taskForm=task.id;
 const dirty=element('div','badge unsaved','Ikke-gemte ændringer');
 dirty.dataset.unsaved=task.id;dirty.setAttribute('role','status');dirty.hidden=!isNew&&!taskDrafts.has(task.id);form.append(dirty);
 const titleLabel=element('label','details-field','Titel');
 const titleInput=element('input','details-input');
 titleInput.name='title';titleInput.required=true;titleInput.maxLength=120;titleInput.value=draft.title??(isNew?'':task.title??task.id);
 titleLabel.append(titleInput);form.append(titleLabel);
 const rootLabel=element('label','details-field','Projektrod');
 const rootInput=element('input','details-input');rootInput.name='projectRoot';rootInput.value=draft.projectRoot??data.workspaceRoot;rootInput.placeholder=data.workspaceRoot;
 rootLabel.append(rootInput);form.append(rootLabel);
 const projectLabel=element('label','details-field','Projekt');
 const projectSelect=element('select','details-input');
 projectSelect.name='directory';projectSelect.required=true;
 if(isNew||task.createDirectory)projectSelect.add(new Option('Ny mappe fra opgavens titel (oprettes ved start)','__new__'));
 for(const project of data.projects)projectSelect.add(new Option(project.relativePath??project.name,project.directory));
 projectSelect.value=draft.createDirectory?'__new__':draft.directory;
 projectLabel.append(projectSelect);
 form.append(projectLabel);
 if(rootInput.value!==data.workspaceRoot){
  void fetch(`/api/projects?root=${encodeURIComponent(rootInput.value)}`).then(response=>response.json()).then(result=>{
   if(!result.projects)return;
   for(const project of result.projects)if(!Array.from(projectSelect.options).some(option=>option.value===project.directory))projectSelect.add(new Option(project.relativePath,project.directory));
   projectSelect.value=draft.createDirectory?'__new__':draft.directory;
  }).catch(error=>showNotice(error.message,true));
 }
 const goalLabel=element('label','details-field','Beskrivelse');
 const goal=element('textarea','details-input',draft.goal);
 goal.name='goal';goal.rows=4;goal.required=true;
 goalLabel.append(goal);form.append(goalLabel);
 const limits=element('div','details-limits');
 for(const [name,label,min,value] of [
  ['minMinutes','Min tid (valgfri)',0,draft.minMinutes??''],
  ['maxMinutes','Max tid (valgfri)',1,draft.maxMinutes??''],
  ['maxIterations','Max reviews',1,draft.maxIterations??'']
 ]){
  const field=element('label','details-field',label);
  const input=element('input','details-input');
  input.name=name;input.type='number';input.min=String(min);input.step='1';if(name==='maxIterations'){input.placeholder='Ingen grænse';input.title='Blank = ingen grænse for udvikler-/supervisor-gennemgange';}input.value=value==null?'':String(value);
  field.append(input);limits.append(field);
 }
 form.append(limits);
 const sessionLabel=element('label','details-field','OpenCode-session');
 const sessionSelect=element('select','details-input');
 sessionSelect.name='session';
 updateSessionOptions(sessionSelect,draft.directory,draft.session);
 sessionLabel.append(sessionSelect);form.append(sessionLabel);
 const modelLabel=element('label','details-field','Model');
 const modelSelect=element('select','details-input');
 modelSelect.name='model';
 let newModel=draft.session?null:draft.model;
 const syncModel=()=>{
  const directory=projectSelect.value;
  const session=(projectSessions.get(directory)??[]).find(item=>item.id===sessionSelect.value);
  modelSelect.replaceChildren();
  modelSelect.disabled=Boolean(sessionSelect.value);
  if(sessionSelect.value){
   const model=session?.model;
   modelSelect.add(new Option(model?`${model.providerID} / ${model.id}`:'Sessionens model',''));
  }else{
   modelSelect.add(new Option('Nightshifts standardmodel',''));
   for(const model of sortedModels(projectModels.get(directory)??[]))modelSelect.add(new Option(`${model.name??model.id} · ${model.providerID}`,modelKey(model)));
   if(newModel&&!Array.from(modelSelect.options).some(option=>option.value===modelKey(newModel)))modelSelect.add(new Option(`${newModel.providerID} / ${newModel.id}`,modelKey(newModel)));
   modelSelect.value=newModel?modelKey(newModel):'';
  }
 };
 modelSelect.addEventListener('change',()=>{newModel=modelSelect.value?JSON.parse(modelSelect.value):null;});
 sessionSelect.addEventListener('change',syncModel);
 modelLabel.append(modelSelect);form.append(modelLabel);
 syncModel();
 if(!projectModels.has(draft.directory)||!projectSessions.has(draft.directory)){
  void loadProjectSessions(draft.directory).then(()=>{
   if(projectSelect.value!==draft.directory)return;
   updateSessionOptions(sessionSelect,draft.directory,sessionSelect.value);
   syncModel();
  }).catch(error=>showNotice(error.message,true));
 }
 const actions=element('div','details-actions');
 const save=element('button','button button-primary','Gem');
 save.type='submit';
 actions.append(save);
 if(isNew){
  const cancel=element('button','button button-quiet','Annuller');
  cancel.type='button';cancel.addEventListener('click',cancelNewTask);
  actions.append(cancel);
 }else{
  const remove=element('button','button button-quiet','Slet');
  remove.type='button';remove.addEventListener('click',()=>deleteTask(task.id));
  actions.append(remove);
 }
 form.append(actions);
 const baseline={title:task.title??task.id,directory:task.directory,projectRoot:task.projectRoot??data.workspaceRoot,createDirectory:task.createDirectory===true,goal:task.goal,minMinutes:task.minMinutes??null,maxMinutes:task.maxMinutes??null,maxIterations:task.maxIterations??null,session:task.session??null,model:task.session?null:task.model??null};
 const trackDraft=()=>{
  const values=readTaskDraft(form);
  const changed=isNew||JSON.stringify(values)!==JSON.stringify(baseline);
  if(changed)taskDrafts.set(task.id,values);else taskDrafts.delete(task.id);
  document.querySelectorAll('[data-unsaved]').forEach(node=>{if(node.dataset.unsaved===task.id)node.hidden=!changed;});
  syncTaskRestartButton(form,task,currentData);
 };
 form.addEventListener('input',trackDraft);
 form.addEventListener('change',async event=>{
  trackDraft();
  if(event.target===rootInput){
   try{
    const response=await fetch(`/api/projects?root=${encodeURIComponent(rootInput.value.trim()||data.workspaceRoot)}`);
    const result=await response.json();if(!response.ok)throw Error(result.error);
    projectSelect.replaceChildren();
    if(isNew||task.createDirectory)projectSelect.add(new Option('Ny mappe fra opgavens titel (oprettes ved start)','__new__'));
    for(const project of result.projects)projectSelect.add(new Option(project.relativePath,project.directory));
    sessionSelect.replaceChildren(new Option('Opret ny ved arbejdsstart',''));newModel=null;syncModel();trackDraft();
   }catch(error){showNotice(error.message,true);}
  }
  if(event.target===projectSelect){
   newModel=null;
   sessionSelect.replaceChildren(new Option('Henter sessioner…',''));
   syncModel();
   sessionSelect.disabled=true;
   trackDraft();
   try{
    await loadProjectSessions(projectSelect.value);
    updateSessionOptions(sessionSelect,projectSelect.value);
   }catch(error){
    sessionSelect.replaceChildren(new Option('Opret ny ved arbejdsstart',''));
    showNotice(error.message,true);
   }finally{
    sessionSelect.disabled=false;
    syncModel();
    trackDraft();
   }
  }
 });
 form.addEventListener('submit',event=>{event.preventDefault();void saveTask(task,form);});
 panel.append(form);
 syncTaskRestartButton(form,task,data);
}

function formatActivityTime(value){
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return 'Tid ukendt';
 return new Intl.DateTimeFormat('da-DK',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(date);
}

function activityDescription(item,taskTitle){
 const task=taskTitle?` for "${taskTitle}"`:'';
 switch(item.type){
  case 'run_started':case 'run_finished':return {title:activityLabels[item.type],detail:null};
  case 'run_failed':case 'handover_error':return {title:activityLabels[item.type],detail:item.message??null};
  case 'handover_requested':case 'handover_created':return {title:activityLabels[item.type],detail:item.session?`Supervisor-session: ${item.session}`:null};
  case 'task_started':return {title:`${activityLabels.task_started}${task}`,detail:null};
  case 'task_edited':return {title:`${activityLabels.task_edited}${task}`,detail:null};
  case 'task_restarted':return {title:`${activityLabels.task_restarted}${task}`,detail:null};
  case 'worker_complete':return {title:`${activityLabels.worker_complete}${task}`,detail:null};
  case 'review':{
   const [decision,...reason]=String(item.message??'').split(':');
   const decisions={ACCEPT:'Accepteret',REVISE:'Ændringer ønsket',BLOCKED:'Blokeret'};
   return {title:`${activityLabels.review}${task} · ${decisions[decision]??decision}`,detail:reason.join(':').trim()||null};
  }
  case 'session_busy':return {title:`${activityLabels.session_busy}${task}`,detail:item.session?`Session: ${item.session}`:null};
  case 'session_idle':return {title:`${activityLabels.session_idle}${task}`,detail:item.session?`Session: ${item.session}`:null};
  case 'recovery':return {title:activityLabels.recovery,detail:`Session: ${item.session??'ukendt'} · forsøg ${item.attempt??'?'}`};
  case 'run_stopped':return {title:activityLabels.run_stopped,detail:item.session?`Session: ${item.session}`:null};
  case 'task_saved':return {title:`${activityLabels.task_saved}${task}`,detail:null};
  case 'task_deleted':return {title:`${activityLabels.task_deleted}${task}`,detail:null};
  case 'permission_requested':return {title:`Tilladelse anmodet${task}`,detail:item.message??null};
  case 'permission_granted':return {title:`Tilladelse givet${task}`,detail:item.message??null};
  case 'permission_error':return {title:`Tilladelse kunne ikke bekræftes${task}`,detail:item.message??null};
  case 'question_requested':return {title:`Spørgsmål til supervisoren${task}`,detail:item.message??null};
  case 'question_answered':return {title:`Supervisoren besvarede spørgsmålet${task}`,detail:item.message??null};
  case 'question_error':return {title:`Spørgsmålet kunne ikke besvares${task}`,detail:item.message??null};
  case 'question_settled_externally':return {title:`Spørgsmålet blev besvaret andetsteds${task}`,detail:item.message??null};
  case 'run_blocked':return {title:'Kørslen er blokeret',detail:item.message??null};
  case 'run_budget_exhausted':return {title:'Kørslens tidsgrænse er nået',detail:item.message??null};
  case 'task_recovering':return {title:`Afstemmer task efter processtop${task}`,detail:item.phase??null};
  case 'task_resumed':return {title:`Task genoptaget${task}`,detail:null};
  case 'native_call_recovered':return {title:`Native arbejde genfundet${task}`,detail:item.session??null};
  case 'recovery_failed':return {title:`Genoptagelse kræver review${task}`,detail:item.message??null};
  case 'input_cancel_requested':return {title:`Annullerer ventende input${task}`,detail:item.messageId??null};
  case 'input_cancel_uncertain':return {title:`Inputannullering er uafklaret${task}`,detail:item.message??null};
  case 'supervisor_action':return {title:`Supervisorhandling ${item.outcome==='rejected'?'afvist':'udført'}${task}`,detail:[item.action,item.message].filter(Boolean).join(': ')};
  case 'session_interrupt_requested':return {title:`Afbryder fejlet session${task}`,detail:item.session??null};
  case 'session_interrupt_uncertain':return {title:`Afbrydelse afventer bekræftelse${task}`,detail:item.message??null};
  case 'session_interrupted':return {title:`Session er stoppet${task}`,detail:item.session??null};
  case 'error':return {title:`${activityLabels.error}${task}`,detail:item.message??null};
  default:return {title:item.type??'Ukendt hændelse',detail:item.message??null};
 }
}

function renderActivity(data){
 const list=byId('activity-list');
 const events=Array.isArray(data.state.events)?data.state.events:[];
 const taskTitles=new Map(data.config.tasks.map(task=>[task.id,task.title??task.id]));
 const recent=[...events].reverse();
 byId('activity-count').textContent=`${events.length} ${events.length===1?'hændelse':'hændelser'}`;
 list.replaceChildren();
 if(!recent.length){
  list.append(element('li','activity-empty','Der er endnu ingen aktivitet.'));
  return;
 }
 for(const item of recent){
  const row=element('li',`activity-item${item.type==='error'?' error':''}${item.type==='review'?' review':''}`);
  const time=element('time','activity-time',formatActivityTime(item.at));
  if(item.at)time.dateTime=item.at;
  const copy=element('div','activity-copy');
  const description=activityDescription(item,taskTitles.get(item.task));
  copy.append(element('p','activity-title',description.title));
  if(description.detail)copy.append(element('p','activity-detail',description.detail));
  row.append(time,copy);
  list.append(row);
 }
}

function readTaskDraft(form){
 return {
  title:form.elements.title.value.trim(),
  directory:form.elements.directory.value,
  projectRoot:form.elements.projectRoot.value.trim()||currentData.workspaceRoot,
  createDirectory:form.elements.directory.value==='__new__',
  goal:form.elements.goal.value,
  minMinutes:form.elements.minMinutes.value===''?null:Number(form.elements.minMinutes.value),
  maxMinutes:form.elements.maxMinutes.value===''?null:Number(form.elements.maxMinutes.value),
  maxIterations:form.elements.maxIterations.value===''?null:Number(form.elements.maxIterations.value),
  session:form.elements.session.value||null,
  model:!form.elements.session.value&&form.elements.model.value?JSON.parse(form.elements.model.value):null
 };
}

function updateSessionOptions(select,directory,selected=''){
 select.replaceChildren(new Option('Opret ny ved arbejdsstart',''));
 for(const session of projectSessions.get(directory)??[]){
  select.add(new Option(session.title,session.id));
 }
 if(selected&&!Array.from(select.options).some(option=>option.value===selected)){
  select.add(new Option(sessionTitles.get(`${directory}\n${selected}`)??selected,selected));
 }
 select.value=selected??'';
}

function updateOpenSessionLabels(){
 const select=byId('task-details').querySelector('select[name="session"]');
 const directory=byId('task-details').querySelector('select[name="directory"]')?.value;
 if(!select||!directory)return;
 for(const option of select.options){
  const title=sessionTitles.get(`${directory}\n${option.value}`);
  if(title)option.textContent=title;
 }
}

async function loadProjectSessions(directory){
 if(!directory||directory==='__custom__'||directory==='__new__'||currentData?.config.tasks.some(task=>task.directory===directory&&task.createDirectory)){projectSessions.set(directory,[]);projectModels.set(directory,defaultModels??[]);return;}
 const response=await fetch(`/api/sessions?directory=${encodeURIComponent(directory)}&root=${encodeURIComponent(byId('task-details').querySelector('[name=projectRoot]')?.value||currentData.workspaceRoot)}`,{cache:'no-store'});
 const data=await response.json();
 if(!response.ok)throw Error(data.error??'Sessioner kunne ikke indlæses');
 projectSessions.set(directory,data.sessions);
 const modelsResponse=await fetch(`/api/models?directory=${encodeURIComponent(directory)}&root=${encodeURIComponent(byId('task-details').querySelector('[name=projectRoot]')?.value||currentData.workspaceRoot)}`,{cache:'no-store'});
 const modelData=await modelsResponse.json();
 if(!modelsResponse.ok)throw Error(modelData.error??'Modeller kunne ikke indlæses');
 projectModels.set(directory,modelData.models);
 for(const session of data.sessions)sessionTitles.set(`${directory}\n${session.id}`,session.title);
}

async function saveTask(task,form){
 if(!form.reportValidity())return;
 const values=readTaskDraft(form);
 try{
  const isNew=Boolean(task.isDraft);
  const id=isNew?taskIdForTitle(values.title):task.id;
  const response=await fetch(isNew?'/api/tasks':`/api/tasks/${encodeURIComponent(task.id)}`,{
   method:isNew?'POST':'PUT',headers:{'content-type':'application/json'},
   body:JSON.stringify({...values,id,...(isNew?{}:{priority:currentData.config.tasks.find(item=>item.id===task.id)?.priority??task.priority})})
  });
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'Opgaven kunne ikke gemmes');
  taskDrafts.delete(task.id);
  if(isNew)newTaskDraft=null;
  selectedTaskId=id;
  showNotice('Opgave gemt. Supervisoren vurderer resultatet op mod den opdaterede beskrivelse.');
  await refresh(true);
 }catch(error){showNotice(error.message,true);}
}

async function restartTask(id,button){
 button.dataset.pending='true';
 button.disabled=true;
 try{
  const data=await post(`/api/tasks/${encodeURIComponent(id)}/restart`);
  showNotice(data.restarting?'Genstart anmodet. Den aktive session afbrydes, og opgaven starter igen.':'Opgaven er sat til genstart.');
  await refresh();
 }catch(error){showNotice(error.message,true);}
 finally{
  delete button.dataset.pending;
  button.disabled=false;
  const form=button.closest('form');
  if(form)syncTaskRestartButton(form,{id},currentData);
 }
}

function renderDefaultModel(data){
 const select=byId('default-model');
 if(savingDefaultModel)return;
 select.replaceChildren(new Option('OpenCodes standardmodel',''));
 for(const model of sortedModels(defaultModels??[]))select.add(new Option(`${model.name??model.id} · ${model.providerID}`,modelKey(model)));
 const selected=data.config.defaultModel;
 if(selected&&!Array.from(select.options).some(option=>option.value===modelKey(selected)))select.add(new Option(`${selected.providerID} / ${selected.id}`,modelKey(selected)));
 select.value=selected?modelKey(selected):'';
 select.disabled=Boolean(!data.openCode.connected||!defaultModels);
}

function renderStopAt(data){
 const field=byId('stop-at');
 // Never touch the field while it is focused or a save is in flight; otherwise sync it to the
 // saved value so the current limit is displayed (the 3 s poll keeps it honest).
 if(field.dataset.saving||document.activeElement===field)return;
 field.value=String(data.config.stopAt??'');
 // The stored value was already server-validated (parseStopAt), so anything re-synced into the
 // field is valid: clear any stale "invalid" state left over from the user's last (possibly bad) edit.
 field.classList.remove('invalid');field.setAttribute('aria-invalid','false');
}
function render(data){
 currentData=data;
 renderDefaultModel(data);
 renderStopAt(data);
 const workspacePath=byId('workspace-path');
 workspacePath.textContent=data.workspaceRoot;
 workspacePath.title=data.workspaceRoot;
 renderTasks(data);
 renderActivity(data);
 const indicator=byId('run-indicator');
 const label=byId('run-label');
 indicator.classList.toggle('running',data.runtime.running||data.runtime.starting);
 indicator.classList.toggle('failed',data.runtime.exitCode!==null&&data.runtime.exitCode!==0);
 label.textContent=data.runtime.running||data.runtime.starting||data.runtime.stopping?'Startet':'Stoppet';
 byId('connection').innerHTML='<i></i> Forbundet';
 const toggle=byId('run-toggle');
 toggle.textContent=data.runtime.running||data.runtime.starting?'Stop Nightshift':'Start Nightshift';
 toggle.classList.toggle('button-danger',data.runtime.running||data.runtime.starting);
 toggle.disabled=data.runtime.starting||data.runtime.stopping;
 byId('new-run').disabled=data.runtime.running||data.runtime.starting||data.runtime.stopping;
 byId('copy-supervisor').disabled=!data.config.supervisor?.session;
}

async function refresh(refreshDetails=false){
 if(draggedTaskId)return;
 try{
  const response=await fetch('/api/dashboard',{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'Dashboard kunne ikke indlæses');
  if(draggedTaskId)return;
  render(data);
  try{
   if(data.openCode.connected){
    if(!defaultModels){
     const modelsResponse=await fetch('/api/models',{cache:'no-store'});
     const modelsData=await modelsResponse.json();
     if(!modelsResponse.ok)throw Error(modelsData.error??'Modeller kunne ikke indlæses');
     defaultModels=modelsData.models;
     renderDefaultModel(data);
    }
    await loadTaskSessionTitles(data.config.tasks);
    if(!draggedTaskId)renderTasks(data,refreshDetails);
   }else if(refreshDetails){
    renderTasks(data,true);
   }
  }catch(error){showNotice(error.message,true);}
 }catch(error){
  byId('connection').textContent='Forbindelse fejlede';
  showNotice(error.message,true);
 }
}

async function loadTaskSessionTitles(tasks){
 const directories=[...new Set(tasks.map(task=>task.directory).filter(directory=>!projectSessions.has(directory)))];
 await Promise.all(directories.map(directory=>loadProjectSessions(directory)));
 updateOpenSessionLabels();
}

async function reorderTasks(fromId,toId,after){
 const ordered=[...currentData.config.tasks].sort((a,b)=>(a.priority??100)-(b.priority??100));
 const from=ordered.findIndex(task=>task.id===fromId);
 const to=ordered.findIndex(task=>task.id===toId);
 if(from<0||to<0)return;
 let destination=to+(after?1:0);
 const [moved]=ordered.splice(from,1);
 if(from<destination)destination--;
 if(from===destination)return;
 ordered.splice(destination,0,moved);
 const previous=currentData.config.tasks;
 currentData.config.tasks=ordered.map((task,index)=>({...task,priority:index+1}));
 renderTasks(currentData);
 try{
  await post('/api/tasks/reorder',{order:ordered.map(task=>task.id)});
  showNotice('Opgaverækkefølge gemt.');
  await refresh();
 }catch(error){
  currentData.config.tasks=previous;
  renderTasks(currentData);
  showNotice(error.message,true);
 }
}

async function addTaskDraft(){
 if(newTaskDraft){
  selectedTaskId=newTaskDraft.id;
  renderTasks(currentData);
  byId('task-details').querySelector('[name="title"]')?.focus();
  return;
 }
 const projects=currentData.projects;
 const directory='__new__';
 newTaskDraft={
  id:'__new-task-draft__',
  createDirectory:true,
  title:'',
  goal:'',
  directory,
  session:null,
  priority:Math.max(0,...currentData.config.tasks.map(task=>task.priority??100))+1
 };
 selectedTaskId=newTaskDraft.id;
 renderTasks(currentData);
 try{
  await loadProjectSessions(directory);
  renderTasks(currentData);
  byId('task-details').querySelector('[name="title"]')?.focus();
 }catch(error){showNotice(error.message,true);}
}

function cancelNewTask(){
 if(newTaskDraft)taskDrafts.delete(newTaskDraft.id);
 newTaskDraft=null;
 selectedTaskId=currentData.config.tasks[0]?.id??null;
 renderTasks(currentData);
}

async function deleteTask(id){
 const title=currentData.config.tasks.find(task=>task.id===id)?.title??id;
 if(!window.confirm(`Slet opgaven "${title}" fra Nightshift?`))return;
 try{
  const response=await fetch(`/api/tasks/${encodeURIComponent(id)}`,{method:'DELETE',headers:{'content-type':'application/json'},body:'{}'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error??'Opgaven kunne ikke slettes');
  taskDrafts.delete(id);
  if(selectedTaskId===id)selectedTaskId=null;
  showNotice('Opgave slettet.');await refresh();
 }catch(error){showNotice(error.message,true);}
}

byId('refresh').addEventListener('click',()=>{sessionTitles.clear();projectSessions.clear();projectModels.clear();defaultModels=null;refresh(true);});
byId('default-model').addEventListener('change',async event=>{
 savingDefaultModel=true;
 const select=event.target;
 select.disabled=true;
 try{
  const model=select.value?JSON.parse(select.value):null;
  await post('/api/settings',{defaultModel:model});
  showNotice('Standardmodel gemt.');
 }catch(error){showNotice(error.message,true);}
 finally{savingDefaultModel=false;await refresh();}
});
const STOP_AT_RE=/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?)?$/;
const STOP_AT_HINT='Stop skal være en dato eller dato+tid, f.eks. 2026-11-10 eller 2026-11-10T01:30 (blank = ingen grænse).';
function stopAtValid(v){const s=String(v??'').trim();return s===''||(STOP_AT_RE.test(s)&&Number.isFinite(Date.parse(s)));}
function markStopAt(field){const valid=stopAtValid(field.value);field.classList.toggle('invalid',!valid);field.setAttribute('aria-invalid',String(!valid));return valid;}
byId('stop-at').addEventListener('input',event=>markStopAt(event.target));
byId('stop-at').addEventListener('change',async event=>{
 const field=event.target;
 const value=field.value.trim()===''?null:field.value.trim();
 if(value!==null&&!stopAtValid(value)){field.classList.add('invalid');field.setAttribute('aria-invalid','true');showNotice(STOP_AT_HINT,true);return;}
 field.dataset.saving='1';
 field.disabled=true;
 try{
  await post('/api/settings',{stopAt:value});
  field.classList.remove('invalid');field.setAttribute('aria-invalid','false');
  showNotice(value===null?'Stop-tidspunkt nulstillet.':'Stop-tidspunkt gemt.');
 }catch(error){showNotice(error.message,true);}
 finally{delete field.dataset.saving;field.disabled=false;await refresh();}
});
byId('add-task').addEventListener('click',()=>void addTaskDraft());
byId('copy-supervisor').addEventListener('click',()=>void copySessionCommand(currentData?.config.supervisor));

byId('run-toggle').addEventListener('click',async()=>{
 if(currentData?.runtime.running){
  try{await post('/api/stop');showNotice('Nightshift stopper sikkert.');await refresh();}
  catch(error){showNotice(error.message,true);}
  return;
 }
 try{
  await post('/api/run',{mode:'live',confirm:true});
  showNotice('Nightshift startet.');await refresh();
 }catch(error){showNotice(error.message,true);}
});
byId('new-run').addEventListener('click',async()=>{
 if(!window.confirm('Nulstil status for alle opgaver? Den aktuelle rapport fjernes.'))return;
 try{await post('/api/new-run');showNotice('Opgavestatus nulstillet.');await refresh();}
 catch(error){showNotice(error.message,true);}
});

refresh();
setInterval(refresh,3000);
