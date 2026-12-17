const sections={overview:'Сводка',queue:'Модерация','content-list':'Контент',people:'Пользователи',recovery:'Сброс пароля',history:'Журнал действий',settings:'Настройки'}
const roles={user:'Пользователь',admin:'Администратор',superuser:'Суперпользователь'}
const access={blocked:'Заблокирован',active:'Активен',archived:'В архиве'}
const flags={registration:'Регистрация новых пользователей',uploads:'Загрузка аудио и видео'}
const categories={media:'Все файлы',music:'Музыка',sound:'Звуки',video:'Видео',playlists:'Плейлисты'}
let panel,section,root
const entries=$('entries')

async function reloadPanel(){
  $('reload').disabled=true
  try{
    await refresh()
    if($('admin-link').hidden){
      location.replace(state.user.id?'/':'/auth?next=/admin')
      return
    }
    panel=await api('admin')
    root=state.user.role==='superuser'
    $('staff-role').textContent=roles[state.user.role]
    $('settings-link').hidden=!root
    $('pending').textContent=panel.totals.pending
    await loadRequests()
    choose()
  }finally{$('reload').disabled=false}
}
function choose(){
  if(!panel) return
  const hash=location.hash.slice(1)
  const next=Object.hasOwn(sections,hash)&&(hash!=='settings'||root)?hash:'overview'
  if(section!==next){
    section=next
    $('lookup').value=''
    const options=section==='people'?{...roles,...access}:section==='content-list'?{...categories,rejected:'Снято и отклонено'}:categories
    $('filter').replaceChildren(new Option('Все',''))
    for(const [key,label] of Object.entries(options)) $('filter').add(new Option(label,key))
  }
  $('section-name').textContent=sections[section]
  for(const a of document.querySelectorAll('#sections a')){
    a.setAttribute('aria-current',a.hash==='#'+section?'page':'false')
  }
  $('metrics').hidden=section!=='overview'
  $('tools').hidden=['overview','settings'].includes(section)
  $('filter').hidden=['history','recovery'].includes(section)
  renderPanel()
}
function matches(...values){
  return values.join(' ').toLowerCase().includes($('lookup').value.trim().toLowerCase())
}
async function change(path,data={}){
  await api(path,data)
  $('modal').close()
  await reloadPanel()
  notify('Изменения сохранены')
}
function confirmAction(title,text,path,reason=false){
  const box=modal(title,'<form><p></p><label hidden>Причина<textarea name="reason" maxlength="400" rows="3"></textarea></label><button class="primary">Подтвердить</button></form>')
  box.querySelector('p').textContent=text
  box.querySelector('label').hidden=!reason
  box.querySelector('textarea').required=reason
  bind(data=>{
    if(reason&&!data.reason.trim()) return notify('Укажите причину')
    return change(path,reason?{reason:data.reason.trim()}:{})
  })
}
function metadata(m){
  const box=modal('Категория и теги','<form><p></p><label>Категория<select name="kind"></select></label><label>Теги через запятую<input name="tags"></label><small>До 10 тегов по 32 символа.</small><button class="primary">Сохранить</button></form>')
  box.querySelector('p').textContent=m.title
  const select=box.querySelector('select')
  for(const kind of m.kind==='video'?['video']:['music','sound']){
    select.add(new Option(kinds[kind],kind,false,kind===m.kind))
  }
  box.querySelector('input').value=m.tags.join(', ')
  bind(data=>change('admin/media/'+m.id,{kind:data.kind,tags:data.tags.split(',').map(s=>s.trim()).filter(Boolean)}))
}
function materialRow(m,resource,author){
  const playlist=resource==='playlists'
  const path='review/'+resource+'/'+m.id+'?revision='+(m.revision||0)+'&status='
  const actions=[]
  if(!playlist||m.status!=='rejected'){
    const preview=link('Открыть ↗',playlist?'/playlists/'+m.id:'/create?preview='+m.id)
    preview.target='_blank'
    preview.rel='noopener'
    actions.push(preview)
  }
  if(m.owner_id&&m.owner_id!=='editor'){
    if(!playlist) actions.push(button('Теги',()=>metadata(m)))
    if(m.status==='pending'){
      const approve=button('Одобрить',()=>change(path+'approved'),'primary')
      if(playlist&&m.layers.some(l=>state.media.find(f=>f.id===l.media_id)?.status!=='approved')){
        approve.disabled=true
        approve.title='Сначала одобрите все файлы'
      }
      actions.push(approve,button('Отклонить',()=>confirmAction('Отклонить материал',m.title,path+'rejected',true),'danger'))
    }else if(m.status==='approved'){
      actions.push(button('Снять',()=>confirmAction('Снять с публикации',m.title+
        (playlist?'':' · Все плейлисты с этим файлом тоже будут сняты.'),path+'withdrawn',true),'danger'))
    }else{
      actions.push(button('На проверку',()=>change(path+'pending'),'outline'))
    }
  }
  return row(m.title,[playlist?'Плейлист':kinds[m.kind],author,statuses[m.status],m.tags?.join(', '),m.reason].filter(Boolean).join(' · '),...actions)
}
function materials(queue,limit=Infinity){
  const people=new Map(panel.people.map(p=>[p.id,p.name]))
  const removed=panel.removed.filter(m=>!state.playlists.some(p=>p.id===m.id))
  const filter=$('filter').value
  let shown=0
  for(const [resource,items] of [['media',state.media],['playlists',[...state.playlists,...removed]]]){
    for(const m of items){
      if(queue!==(m.status==='pending')) continue
      if(!queue&&m.public===false) continue
      if(filter&&![resource,m.kind,m.status].includes(filter)) continue
      const author=people.get(m.owner_id)||'MixFon'
      if(!matches(m.title,author,...(m.tags||[]))) continue
      entries.append(materialRow(m,resource,author))
      if(++shown===limit) return
    }
  }
  if(!shown) entries.append(element('p','muted',queue&&!panel.totals.pending?'Очередь пуста':'Ничего не найдено'))
}
function peopleList(){
  for(const u of panel.people){
    if(!matches(u.name,roles[u.role])||($('filter').value&&![u.state,u.role].includes($('filter').value))) continue
    const actions=[]
    const path='admin/users/'+u.id+'?state='
    if(u.role!=='superuser'&&(root||u.role==='user'&&u.state!=='archived')){
      if(u.state==='active'){
        if(root){
          const label=u.role==='admin'?'Снять права':'Назначить админом'
          actions.push(button(label,()=>confirmAction(label,u.name,'users/'+u.id+'?role='+(u.role==='admin'?'user':'admin'))))
        }
        actions.push(button('Заблокировать',()=>confirmAction('Заблокировать аккаунт',u.name+' · Все сеансы завершатся.',path+'blocked'),'danger'))
      }else actions.push(button('Восстановить',()=>confirmAction('Восстановить доступ',u.name,path+'active'),'outline'))
      if(root&&u.state!=='archived'){
        actions.push(button('В архив',()=>confirmAction('Архивировать аккаунт',u.name+' · Вход будет закрыт. Публикации сохранятся.',path+'archived')))
      }
    }
    entries.append(row(u.name,roles[u.role]+' · '+access[u.state],...actions))
  }
}
async function loadRequests(){
  panel.requests=await api('admin/recovery')
  $('reset-count').textContent=panel.requests.length
}
async function issueCode(request,submit){
  submit.disabled=true
  try{
    const result=await api('admin/recovery/'+request.id+'/issue',{})
    const deadline=new Date(result.expires_at*1000).toLocaleTimeString('ru-RU')
    const box=modal('Отправьте код вручную',`
      <p>Отправьте текст из поля ниже со своей почты на адрес <strong></strong>.</p>
      <textarea readonly rows="5" aria-label="Текст письма"></textarea>
      <small>Код действует до ${deadline} по местному времени. После закрытия окна он больше не отобразится.</small>`)
    box.querySelector('strong').textContent=result.email
    const message=box.querySelector('textarea')
    message.value='Ваш код восстановления пароля MixFon: '+result.code+
      '\n\nКод действует 30 минут с момента выдачи. Если вы не запрашивали сброс, проигнорируйте это письмо.'
    box.append(button('Скопировать текст письма',async()=>{
      message.select()
      try{
        await navigator.clipboard.writeText(message.value)
        notify('Текст скопирован')
      }catch{notify('Скопируйте выделенный текст вручную')}
    },'primary'))
    function clearMessage(){
      message.value=''
      window.removeEventListener('pagehide',clearMessage)
    }
    window.addEventListener('pagehide',clearMessage)
    $('modal').addEventListener('close',clearMessage,{once:true})
  }finally{
    submit.disabled=false
    await loadRequests()
    if(section==='recovery') renderPanel()
  }
}
function renderPanel(){
  entries.replaceChildren()
  if(section==='overview'){
    $('metrics').replaceChildren()
    for(const [key,title,href] of [['pending','На проверке','queue'],['users','Пользователи','people'],['playlists','Плейлисты','content-list'],['media','Медиафайлы','content-list']]){
      const a=link('','#'+href)
      a.append(element('small','',title),element('strong','',panel.totals[key]))
      $('metrics').append(a)
    }
    entries.append(link('Очередь проверки →','#queue','queue-title'))
    materials(true,5)
  }else if(section==='queue'||section==='content-list') materials(section==='queue')
  else if(section==='people') peopleList()
  else if(section==='recovery'){
    for(const request of panel.requests){
      if(!matches(request.name,request.email)) continue
      const date=new Date(request.created_at*1000).toLocaleString('ru-RU')
      entries.append(row(request.name,request.email+' · '+date,
        button('Получить код',event=>issueCode(request,event.currentTarget),'primary')))
    }
  }
  else if(section==='history'){
    for(const event of panel.history){
      if(!matches(event.actor,event.action,event.target,event.detail)) continue
      const date=new Date(event.created_at/1000).toLocaleString('ru-RU')
      entries.append(row(event.action+' · '+event.target,[date,event.actor,event.detail].filter(Boolean).join(' · ')))
    }
  }else if(section==='settings'&&root){
    for(const [key,title] of Object.entries(flags)){
      const on=panel.settings[key]
      const text=on?'Отключить':'Включить'
      entries.append(row(title,on?'Разрешено':'Отключено',button(text,()=>confirmAction(text,title,'admin/settings/'+key+'?enabled='+!on),'outline')))
    }
  }
  if(!entries.children.length) entries.append(element('p','muted','Нет записей'))
}
$('lookup').oninput=$('filter').onchange=renderPanel
$('reload').onclick=reloadPanel
window.onhashchange=choose
window.onpageshow=e=>{if(e.persisted) reloadPanel()}
reloadPanel()

setInterval(async()=>{
  if(document.hidden||!panel||$('modal').open||$('reload').disabled) return
  await loadRequests()
  if(section==='recovery') renderPanel()
},30000)
