const $ = id => document.getElementById(id)
const icons = {
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  left:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7',
  prev:'M5 5v14M19 5L8 12l11 7z',next:'M19 5v14M5 5l11 7-11 7z',
  volume:'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q7 7 0 14',
  heart:'M12 21L3 12C-2 5 7 0 12 6C17 0 26 5 21 12Z',
  list:'M3 5h17M3 11h11M3 17h7m6 3V11l5-1m-5 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  plus:'M12 4v16M4 12h16',close:'M6 6l12 12M6 18L18 6',
  check:'M4 12l5 5L20 6',save:'M6 3h12v18l-6-4-6 4z',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  music:'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M20 16a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  rain:'M6 15a5 5 0 0 1 1-10 6 6 0 0 1 11 2 4 4 0 0 1 0 8M9 14l-2 6m7-6-2 6m6-2-1 3',
  waves:'M2 7q3-4 7 0t7 0 6 0M2 12q3-4 7 0t7 0 6 0M2 17q3-4 7 0t7 0 6 0',
  sound:'M3 10v4m5-9v14m5-16v18m5-14v10m4-7v4',
  video:'M3 6h12v12H3zM15 10l6-3v10l-6-3',
  mute:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m-6 0 6-6',
  play:'M7 4L20 12 7 20Z',pause:'M6 5h4v14H6zM15 5h4v14h-4z'
}
function icon(name){
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play','pause'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[name]}"/></svg>`
}
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))
const kinds = {music:'Музыка',sound:'Звуки',video:'Видео'}
const statuses = {approved:'Одобрен',pending:'На проверке',rejected:'Отклонён'}
let state, timer
function notify(message){
  const toast=$('toast')
  const container=$('modal').open ? $('modal') : document.body
  container.append(toast)
  toast.textContent=message
  toast.hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>toast.hidden=true,4000)
}
async function api(path, body){
  const options=body===undefined ? {} : {method:'POST',body:body instanceof File ? body : JSON.stringify(body),
    headers:{'Content-Type':body instanceof File ? 'application/octet-stream':'application/json'}}
  const response=await fetch('/api/'+path,options)
  const data=await response.json()
  if(!response.ok) throw Error(typeof data.detail==='string'?data.detail:'Проверьте заполнение полей')
  return data
}
window.addEventListener('unhandledrejection',e=>notify(e.reason.message))
async function refresh(){
  state=await api('state')
  $('account').innerHTML=icon('user')
  $('account').append(state.user.name||'Войти')
  $('review').hidden=!['admin','superuser'].includes(state.user.role)
}
function button(label,action,style=''){
  const b=document.createElement('button')
  b.type='button'
  b.className=style
  b.textContent=label
  b.onclick=action
  return b
}
function row(title,subtitle,...actions){
  const el=document.createElement('div'), label=document.createElement('span'), info=document.createElement('small')
  el.className='row'
  info.textContent=subtitle
  label.append(title,info)
  el.append(label,...actions)
  return el
}
function modal(title,html=''){
  $('heading').textContent=title
  $('content').innerHTML=html
  $('toast').hidden=true
  $('modal').showModal()
  return $('content')
}
$('close').onclick=()=>$('modal').close()
function bind(action){
  const form=document.querySelector('form')
  form.onsubmit=async e=>{
    e.preventDefault()
    const submit=e.submitter
    submit.disabled=true
    try{await action(Object.fromEntries(new FormData(form)),submit)}
    finally{submit.disabled=false}
  }
}
function login(next){
  modal('Аккаунт','<form><input name="name" autocomplete="username" required pattern="[a-zA-Zа-яА-ЯёЁ0-9._\\-]{3,32}" placeholder="Имя пользователя"><input name="password" type="password" autocomplete="current-password" required minlength="8" maxlength="128" placeholder="Пароль"><small>Имя от 3 до 32 символов. Пароль от 8 символов.</small><button class="primary" value="login">Войти</button><button value="register">Зарегистрироваться</button></form>')
  bind(async(data,b)=>{
    await api('auth/'+b.value,data)
    await refresh()
    $('modal').close()
    if(next) next()
    else location.reload()
  })
}
$('account').onclick=async()=>{
  await refresh()
  if(!state.user.id) return login()
  const box=modal(state.user.name)
  box.append(link('Мой профиль','/authors/'+state.user.id))
  for(const m of state.media.filter(m=>m.owner_id===state.user.id)) box.append(row(m.title,statuses[m.status]))
  for(const u of state.users.filter(u=>u.role!=='superuser')){
    const admin=u.role==='admin'
    box.append(row(u.name,admin?'Администратор':'Пользователь',button(admin?'Снять права':'Назначить админом',async()=>{
      await api('users/'+u.id+'?role='+(admin?'user':'admin'),{})
      $('account').click()
    })))
  }
  box.append(button('Выйти',async()=>{await api('logout',{});location.reload()},'outline'))
}
$('review').onclick=async()=>{
  await refresh()
  const box=modal('На проверке')
  for(const resource of ['media','playlists']){
    for(const m of state[resource].filter(item=>item.status==='pending')){
      const decide=async status=>{
        await api('review/'+resource+'/'+m.id+'?status='+status+'&revision='+(m.revision||0),{})
        $('review').click()
      }
      const preview=link('Проверить',m.layers?'/playlists/'+m.id:'/create?preview='+m.id)
      box.append(row(m.title,kinds[m.kind]||'Плейлист',preview,button('Одобрить',()=>decide('approved'),'outline'),button('Отклонить',()=>decide('rejected'))))
    }
  }
  if(!box.children.length) box.append('Все материалы проверены')
}

function element(tag,style='',label=''){
  const node=document.createElement(tag)
  node.className=style
  node.textContent=label
  return node
}
function link(label,path,style=''){
  const node=element('a',style,label)
  node.href=path
  return node
}
function published(p){
  return p.public && p.status==='approved'
}
function authorLink(p){
  const a=link(p.author,'/authors/'+p.owner_id,'author')
  a.prepend(element('span','avatar',p.author[0].toUpperCase()))
  return a
}
function mediaFor(p){
  return p.layers.map(l=>state.media.find(m=>m.id===l.media_id)).filter(Boolean)
}
function artwork(p){
  const ids=p?.layers.map(l=>l.media_id)
  if(ids?.includes('0')) return '/static/media/0.jpg'
  if(ids?.includes('1')) return '/static/media/1.jpg'
  const themes=['forest','sea','city','lake']
  const chosen=themes.includes(p?.id)?p.id:themes[parseInt(p?.id?.slice(-2),16)%4]||'lake'
  return '/static/media/'+chosen+'.svg'
}
function favoriteButton(p,after){
  const b=button('',async()=>{
    if(!state.user.id) return login(()=>b.click())
    b.disabled=true
    try{
      await api('favorites/'+p.id+'?enabled='+!p.favorite,{})
      p.favorite=!p.favorite
      const fresh=state.playlists.find(item=>item.id===p.id)
      if(fresh) fresh.favorite=p.favorite
      for(const other of document.querySelectorAll('.heart')){
        if(other.dataset.playlist===p.id) update(other)
      }
      after?.()
    }finally{b.disabled=false}
  },'heart')
  b.dataset.playlist=p.id
  function update(b){
    b.innerHTML=icon('heart')
    b.setAttribute('aria-pressed',String(!!p.favorite))
    b.title=p.favorite?'Убрать из избранного':'В избранное'
    b.ariaLabel=b.title
  }
  update(b)
  return b
}
for(const a of document.querySelectorAll('nav a,.create')){
  if(a.pathname===location.pathname) a.setAttribute('aria-current','page')
}
