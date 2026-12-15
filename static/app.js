const $ = id => document.getElementById(id)
const icons = {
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
let state, current, playing=false, timer
const tracks = new Map()
const film = $('film')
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
function fade(track){
  cancelAnimationFrame(track.frame)
  const start=performance.now(), from=track.player.volume
  const to=playing&&!track.muted?track.volume/100:0
  function step(now){
    const t=Math.min(1,(now-start)/250)
    track.player.volume=Math.min(1,Math.max(0,from+(to-from)*t))
    if(t<1) track.frame=requestAnimationFrame(step)
    else {
      track.frame=null
      if(!playing) track.player.pause()
    }
  }
  track.frame=requestAnimationFrame(step)
}
function sync(track){
  if(playing) track.player.play().catch(error=>{
    if(error.name!=='AbortError') notify('Не удалось воспроизвести «'+track.item.title+'»')
  })
  fade(track)
}
function toggle(value){
  playing=value && tracks.size>0
  tracks.forEach(sync)
  $('play').innerHTML=icon(playing?'pause':'play')
  $('play').ariaLabel=playing?'Пауза':'Воспроизвести'
}
$('play').onclick=()=>tracks.size?toggle(!playing):catalog()
function remove(key){
  const t=tracks.get(key)
  cancelAnimationFrame(t.frame)
  t.player.pause()
  t.player.removeAttribute('src')
  t.player.load()
  tracks.delete(key)
  if(!tracks.size) toggle(false)
}
function add(key,volume=50){
  const item=state.media.find(m=>m.id===key)
  if(!item||tracks.has(key)) return
  const video=item.kind==='video'
  const resume=playing
  if(video) for(const [id,t] of tracks) if(t.player===film) remove(id)
  if(tracks.size>=12) return notify('В миксе уже 12 слоёв')
  const player=video?film:new Audio()
  player.muted=false
  player.loop=true
  player.volume=0
  player.src='/api/media/'+key
  const track={item,volume,player}
  tracks.set(key,track)
  if(resume&&!playing) toggle(true)
  else sync(track)
}
function render(){
  $('layers').replaceChildren()
  for(const [key,t] of tracks){
    const el=document.createElement('div')
    el.innerHTML='<div class="track"><button class="sound"></button><span></span><button aria-label="Убрать слой">'+icon('close')+'</button></div><div class="level"><input type="range" min="0" max="100"><span></span></div>'
    const mute=el.querySelector('button'), slider=el.querySelector('input')
    el.querySelector('span').textContent=t.item.title
    el.querySelector('button:last-child').onclick=()=>{remove(key);render()}
    function update(){
      mute.innerHTML=icon(t.muted?'mute':['rain','waves'].includes(key)?key:t.item.kind)
      mute.ariaLabel=(t.muted?'Включить ':'Выключить ')+t.item.title
      slider.value=t.muted?0:t.volume
      slider.style.setProperty('--value',slider.value+'%')
      el.querySelector('.level span').textContent=slider.value+'%'
    }
    slider.ariaLabel='Громкость '+t.item.title
    slider.oninput=()=>{t.muted=false;t.player.muted=false;t.volume=+slider.value;fade(t);update()}
    mute.onclick=()=>{t.muted=!t.muted;t.player.muted=false;fade(t);update()}
    update()
    $('layers').append(el)
  }
  if(!tracks.size) $('layers').append('Добавьте музыку, звуки или видео')
}
function openMix(mix){
  toggle(false)
  tracks.forEach((_,id)=>remove(id))
  current=mix
  $('title').textContent=mix?.title||'Новый микс'
  mix?.layers.forEach(l=>add(l.media_id,l.volume))
  render()
  $('modal').close()
}
$('screen').onclick=async()=>{
  if(document.fullscreenElement) return document.exitFullscreen()
  if(film.hasAttribute('src')){
    await film.requestFullscreen()
  } else await document.documentElement.requestFullscreen()
}
document.addEventListener('fullscreenchange',()=>{
  film.controls=document.fullscreenElement===film
})
film.onplay=()=>{if(film.controls&&!playing) toggle(true)}
film.onpause=()=>{if(film.controls&&playing) toggle(false)}
film.onvolumechange=()=>{
  if(!film.controls) return
  const track=Array.from(tracks.values()).find(t=>t.player===film)
  if(track && !track.frame){
    track.volume=Math.round(film.volume*100)
    track.muted=film.muted
    render()
  }
}
function categories(){
  return Object.entries(kinds).map(([v,k])=>`<option value="${v}">${k}</option>`).join('')
}
function catalog(){
  const box=modal('Каталог',`<input id="search" placeholder="Название или тег"><select id="kind"><option value="">Все категории</option>${categories()}</select><div id="results"></div>`)
  function filter(){
    $('results').replaceChildren()
    for(const m of state.media){
      if(m.status!=='approved'&&!(m.owner_id===state.user.id&&m.status==='pending')) continue
      if($('kind').value && $('kind').value!==m.kind) continue
      if(![m.title,...m.tags].join(' ').toLowerCase().includes($('search').value.toLowerCase())) continue
      const b=button(tracks.has(m.id)?'В миксе':'+ Добавить',()=>{add(m.id);render();$('modal').close()})
      b.disabled=tracks.has(m.id)
      $('results').append(row(m.title,[kinds[m.kind],...m.tags,m.status==='pending'?'На проверке':''].filter(Boolean).join(' · '),b))
    }
    if(!$('results').children.length) $('results').append('Ничего не найдено')
  }
  $('search').oninput=$('kind').onchange=filter
  filter()
  box.append(button('Загрузить файл',upload,'outline'))
}
$('add').onclick=async()=>{await refresh();catalog()}
function upload(){
  if(!state.user.id) return login(upload)
  modal('Загрузить файл',`<form><input name="title" placeholder="Название" required maxlength="80"><select name="kind">${categories()}</select><input name="tags" placeholder="Теги через запятую"><input id="file" type="file" required accept=".mp3,.ogg,.wav,.mp4,.webm"><small>MP3, OGG, WAV, MP4 или WebM до 100 МБ. Файл отправится на проверку.</small><button class="primary">Загрузить и добавить</button></form>`)
  bind(async data=>{
    const key=await api('media?'+new URLSearchParams(data),$('file').files[0])
    await refresh()
    add(key);render();$('modal').close()
    notify('Файл отправлен на проверку')
  })
}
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
    next?.()
  })
}
$('account').onclick=async()=>{
  await refresh()
  if(!state.user.id) return login()
  const box=modal(state.user.name)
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
function save(){
  if(!state.user.id) return login(save)
  if(!tracks.size) return catalog()
  const own=current?.owner_id===state.user.id
  modal(own?'Изменить плейлист':'Сохранить плейлист','<form><input id="name" name="title" required maxlength="80" placeholder="Название"><label><input id="public" type="checkbox" name="public"> Публичный плейлист</label><small>Плейлист станет доступен после проверки. Одобренные файлы попадут в общий каталог.</small><button class="primary">Отправить на проверку</button></form>')
  $('name').value=$('title').textContent
  $('public').checked=own&&current.public
  bind(async data=>{
    const layers=Array.from(tracks,([media_id,t])=>({media_id,volume:t.muted?0:t.volume}))
    const id=await api('playlists',{title:data.title,public:!!data.public,layers,...(own?{id:current.id,revision:current.revision}:{})})
    await refresh()
    current=state.playlists.find(p=>p.id===id)
    $('title').textContent=current.title
    $('modal').close()
    notify('Плейлист отправлен на проверку')
  })
}
$('save').onclick=save
$('library').onclick=async()=>{
  await refresh()
  const box=modal('Плейлисты')
  box.append(button('+ Новый микс',()=>openMix(null),'outline'))
  for(const p of state.playlists){
    const own=p.owner_id===state.user.id
    if(!own&&(!p.public||p.status!=='approved')) continue
    const action=button(p.status==='approved'?'Открыть':'Исправить',()=>openMix(p))
    box.append(row(p.title,(own?'Мой · ':'')+(p.public?'Публичный':'Приватный')+' · '+statuses[p.status],action))
  }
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
      const preview=button('Проверить',()=>openMix(m.layers?m:{title:m.title,layers:[{media_id:m.id,volume:60}]}))
      box.append(row(m.title,kinds[m.kind]||'Плейлист',preview,button('Одобрить',()=>decide('approved'),'outline'),button('Отклонить',()=>decide('rejected'))))
    }
  }
  if(!box.children.length) box.append('Все материалы проверены')
}
refresh().then(()=>{
  add('piano',45);add('rain',65);add('waves',30)
  toggle(false);render()
})
