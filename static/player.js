let current, playing=false
const tracks=new Map()
const film=$('film')
const transport={position:0,startedAt:0,timer:null}
function elapsed(){
  return transport.position+(playing?(performance.now()-transport.startedAt)/1000:0)
}
function setTransport(seconds){
  clearTimeout(transport.timer)
  transport.position=Math.max(0,seconds)
  transport.startedAt=performance.now()
}
function align(track,seconds=elapsed()){
  const player=track.player
  if(!Number.isFinite(player.duration)||!player.duration||player.readyState<1) return
  const target=seconds%player.duration
  if(Math.abs(player.currentTime-target)>0.05) player.currentTime=target
}
function alignAll(){
  tracks.forEach(track=>align(track))
}
function headroom(){
  const active=Array.from(tracks.values()).filter(t=>!t.muted&&t.volume>0).length
  return 1/Math.sqrt(Math.max(1,active))
}
function targetVolume(track){
  if(!playing||track.muted) return 0
  return Math.min(1,track.volume*Number($('master').value)/10000*headroom())
}
function applyGains(){
  tracks.forEach(fade)
}
function fade(track){
  cancelAnimationFrame(track.frame)
  const start=performance.now(), from=track.player.volume, to=targetVolume(track)
  if(Math.abs(to-from)<0.001){
    track.player.volume=to
    if(!playing) track.player.pause()
    return
  }
  function step(now){
    const t=Math.min(1,(now-start)/500), k=t*t*(3-2*t)
    track.player.volume=Math.min(1,Math.max(0,from+(to-from)*k))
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
  const next=value && tracks.size>0
  if(next===playing){
    applyGains()
    return
  }
  if(playing){
    transport.position=elapsed()
    transport.startedAt=performance.now()
    const pauseAt=transport.position
    clearTimeout(transport.timer)
    transport.timer=setTimeout(()=>{
      if(playing) return
      transport.position=pauseAt+0.5
      if(current) progress()
    },500)
  }
  playing=next
  transport.startedAt=performance.now()
  if(playing){
    clearTimeout(transport.timer)
    alignAll()
    tracks.forEach(sync)
  } else applyGains()
  $('status').textContent=playing?'Воспроизведение':tracks.size?'На паузе':'Добавьте дорожку'
  $('play').innerHTML=icon(playing?'pause':'play')
  $('play').ariaLabel=playing?'Пауза':'Воспроизвести'
  $('stage-play').innerHTML=$('play').innerHTML
  $('stage-play').ariaLabel=$('play').ariaLabel
}
$('play').onclick=()=>tracks.size?toggle(!playing):catalog()
$('stage-play').onclick=$('play').onclick
function remove(key){
  const t=tracks.get(key)
  cancelAnimationFrame(t.frame)
  t.player.pause()
  t.player.removeAttribute('src')
  t.player.load()
  tracks.delete(key)
  if(!tracks.size){
    toggle(false)
    setTransport(0)
  } else applyGains()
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
  if(video){
    film.poster=item.poster||(['0','1'].includes(key)?'/static/media/'+key+'.jpg':'')
    film.preload=film.poster?'metadata':'auto'
  }
  player.src='/api/media/'+key
  const track={item,volume,player}
  tracks.set(key,track)
  player.addEventListener('loadedmetadata',()=>{
    align(track)
    if(playing) sync(track)
  },{once:true})
  if(resume&&!playing) toggle(true)
  else {
    align(track)
    sync(track)
  }
  applyGains()
}
function render(){
  updateTransport()
  updateActions()
  $('layers').replaceChildren()
  let tracksIndex=0
  for(const [key,t] of tracks){
    const el=document.createElement('div')
    el.innerHTML='<div class="track"><button class="sound"></button><span></span><button aria-label="Убрать слой">'+icon('close')+'</button></div><div class="level"><input type="range" min="0" max="100"><span></span></div>'
    const mute=el.querySelector('button'), slider=el.querySelector('input')
    el.querySelector('span').textContent=t.item.title
    el.querySelector('button:last-child').title='Убрать «'+t.item.title+'»'
    el.querySelector('button:last-child').onclick=()=>{remove(key);render()}
    function update(){
      const silent=t.muted||!t.volume
      mute.innerHTML=icon(silent?'mute':['rain','waves'].includes(key)?key:t.item.kind)
      mute.title=mute.ariaLabel=(silent?'Включить ':'Выключить ')+t.item.title
      mute.setAttribute('aria-pressed',String(!silent))
      slider.value=silent?0:t.volume
      paintRange(slider)
      el.querySelector('.level span').textContent=slider.value+'%'
    }
    slider.ariaLabel='Громкость '+t.item.title
    slider.oninput=()=>{t.muted=false;t.volume=+slider.value;applyGains();update();updateActions()}
    mute.onclick=()=>{
      t.muted=t.volume>0&&!t.muted
      if(!t.volume) t.volume=50
      applyGains()
      update()
      updateActions()
    }
    update()
    el.style.setProperty('--tone',['#ffa087','#9bcde8','#f1c276','#afabfa','#87dbb2'][tracksIndex++%5])
    $('layers').append(el)
  }
  if(!tracks.size){
    const empty=element('div','empty-tracks')
    empty.append(element('strong','','С чего начнём?'),element('small','','Выберите музыку, звуки или видео.'),
      button('Открыть каталог',()=>$('add').click(),'outline'))
    $('layers').append(empty)
  }
}
function openMix(mix){
  toggle(false)
  tracks.forEach((_,id)=>remove(id))
  $('saved-message').hidden=true
  current=mix
  heading()
  mix?.layers.forEach(l=>add(l.media_id,l.volume))
  render()
  $('modal').close()
}
$('screen').onclick=async()=>{
  if(document.fullscreenElement) return document.exitFullscreen()
  await $('stage').requestFullscreen()
}
$('replace').onclick=async()=>{
  await refresh()
  catalog()
  $('kind').value='video'
  $('kind').onchange()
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
  if(!state.user.id) return login('upload')
  modal('Загрузить файл',`<form><input name="title" placeholder="Название" required maxlength="80"><select name="kind">${categories()}</select><input name="tags" placeholder="Теги через запятую"><input id="file" type="file" required accept=".mp3,.ogg,.wav,.mp4,.webm"><small>MP3, OGG, WAV, MP4 или WebM до 100 МБ. Файл отправится на проверку.</small><button class="primary">Загрузить и добавить</button></form>`)
  bind(async data=>{
    const key=await api('media?'+new URLSearchParams(data),$('file').files[0])
    await refresh()
    add(key);render();$('modal').close()
    notify('Файл отправлен на проверку')
  })
}
function mixLayers(){
  return Array.from(tracks,([media_id,t])=>({media_id,volume:t.muted?0:t.volume}))
}
function ownMix(){
  return !!current?.id&&current.owner_id===state.user.id
}
function changed(){
  const initial=current?.layers||[]
  return initial.length!==tracks.size||mixLayers().some((l,i)=>
    l.media_id!==initial[i].media_id||l.volume!==initial[i].volume)
}
function saveAction(){
  if(ownMix()) return changed()?['save','Сохранить изменения']:['edit','Изменить плейлист']
  return current?.author?['copy','Сохранить копию']:['save','Сохранить плейлист']
}
function updateActions(){
  const dirty=changed()
  $('changes').hidden=!dirty
  $('reset').title=current?'Восстановить исходные дорожки и громкость':'Убрать все дорожки'
  if(dirty) $('saved-message').hidden=true
  $('track-count').textContent=tracks.size
  const [symbol,label]=saveAction()
  const b=$('save')
  if(b.dataset.label!==label){
    b.dataset.label=label
    b.innerHTML=icon(symbol)
    b.append(label)
  }
  b.disabled=!tracks.size
  b.title=!tracks.size?'Добавьте хотя бы одну дорожку':!state.user.id?'Чтобы сохранить плейлист, войдите в аккаунт':label
}
$('dismiss').onclick=()=>$('saved-message').hidden=true
$('reset').onclick=()=>{
  const resume=playing
  openMix(current)
  if(resume&&tracks.size) toggle(true)
}
function save(){
  if(!tracks.size) return
  if(!state.user.id) return login('save')
  const own=ownMix()
  const copy=!own&&!!current?.author
  const action=own?'Сохранить изменения':saveAction()[1]
  const box=modal(saveAction()[1],`
    <form id="save-form">
      <label>Название плейлиста
        <input id="mix-name" name="title" required maxlength="80" placeholder="Например, дождливый вечер">
      </label>
      <fieldset>
        <legend>Кто сможет слушать</legend>
        <label><input type="radio" name="visibility" value="private" checked>${icon('lock')}Только я</label>
        <label><input type="radio" name="visibility" value="public">${icon('world')}Все</label>
      </fieldset>
      <small id="save-note"></small>
      <div class="bar">
        <button id="cancel-save" type="button">Отмена</button>
        <button id="confirm-save" class="primary"></button>
      </div>
    </form>`)
  const name=$('mix-name')
  name.value=current?.title||''
  const form=$('save-form')
  const visibility=form.elements.visibility
  visibility.value=own&&current.public?'public':'private'
  const confirm=$('confirm-save')
  confirm.textContent=action
  $('cancel-save').onclick=()=>$('modal').close()
  function validate(){
    const same=own&&!changed()&&name.value.trim()===current.title&&
      (visibility.value==='public')===!!current.public
    confirm.disabled=same||!name.value.trim()
    const info=[]
    if(copy) info.push('Копия появится в «Моих плейлистах». Оригинал останется у автора.')
    if(same) info.push('Измените название или доступ, чтобы сохранить.')
    else if(own&&current.public&&current.status==='approved'){
      info.push(visibility.value==='public'
        ?'Плейлист исчезнет из обзора до повторной проверки.'
        :'Плейлист исчезнет из обзора. После проверки он будет доступен только вам.')
    }else info.push('После сохранения плейлист отправится на проверку.')
    if([...tracks.values()].some(t=>t.item.status==='pending')){
      info.push('Одобренные файлы попадут в общий каталог при любом выборе доступа.')
    }
    $('save-note').textContent=info.join(' ')
  }
  form.oninput=validate
  validate()
  name.focus()
  name.select()
  form.onsubmit=async event=>{
    event.preventDefault()
    if(confirm.disabled) return
    const payload={title:name.value.trim(),public:visibility.value==='public',layers:mixLayers()}
    if(own) Object.assign(payload,{id:current.id,revision:current.revision})
    confirm.textContent='Сохранение…'
    confirm.disabled=true
    const dialog=$('modal')
    dialog.oncancel=e=>e.preventDefault()
    $('close').disabled=$('cancel-save').disabled=name.disabled=true
    box.querySelector('fieldset').disabled=true
    try{
      const id=await api('playlists',payload)
      current={...payload,id,owner_id:state.user.id,author:state.user.name,status:'pending',
        revision:own?payload.revision+1:1}
      state.playlists=[current,...state.playlists.filter(p=>p.id!==id)]
      history.replaceState(null,'','/playlists/'+id)
      heading()
      updateTransport()
      updateActions()
      dialog.close()
      $('saved-message').hidden=false
    }catch(error){
      notify(error.message)
    }finally{
      dialog.oncancel=null
      $('close').disabled=$('cancel-save').disabled=name.disabled=false
      box.querySelector('fieldset').disabled=false
      confirm.textContent=action
      validate()
    }
  }
}
$('save').onclick=save

function heading(){
  $('title').textContent=current?.title||'Новый микс'
  document.title=$('title').textContent+' · MixFon'
  $('byline').replaceChildren()
  $('bookmark').replaceChildren()
  const own=ownMix()
  if(current?.author) $('byline').append(authorLink(current))
  if(own) $('byline').append(element('small','',[statuses[current.status],current.reason].filter(Boolean).join(' · ')))
  if(current&&published(current)) $('bookmark').append(favoriteButton(current))
  if(own) $('byline').append(element('small','',current.public?'Публичный':'Приватный'))
  if(!current) $('byline').append(element('small','','Добавьте дорожки и настройте их громкость'))
  const allowSwitch=current&&published(current)&&state.playlists.filter(published).length>1
  $('prev').hidden=$('next').hidden=!allowSwitch
}
function lead(){
  const all=Array.from(tracks.values())
  return (all.find(t=>t.item.kind==='music')||all[0])?.player
}
function clock(seconds){
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}
function progress(){
  const player=lead()
  const total=Number.isFinite(player?.duration)?player.duration:0
  const position=total?elapsed()%total:0
  $('elapsed').textContent=clock(player?position:0)
  $('duration').textContent=clock(total)
  $('progress').disabled=!total
  $('progress').value=total?1000*position/total:0
  paintRange($('progress'))
}
function updateTransport(){
  updateMaster()
  const music=Array.from(tracks.values()).find(t=>t.item.kind==='music')
  const video=Array.from(tracks.values()).find(t=>t.item.kind==='video')
  $('scene').hidden=!!video||current?.id!=='lake'
  if(!$('scene').hidden&&!$('scene').dataset.loaded){
    const script=document.createElement('script')
    script.src='/static/landscape.js'
    document.head.append(script)
    $('scene').dataset.loaded='true'
  }
  $('visual').textContent=video?.item.title||'Обложка плейлиста'
  $('track-title').textContent=music?.item.title||$('title').textContent
  const image=artwork({id:current?.id,layers:mixLayers()})
  $('stage').style.backgroundImage=$('art').style.backgroundImage='url('+image+')'
  $('status').textContent=playing?'Воспроизведение':tracks.size?'Готово к запуску':'Добавьте дорожку'
  for(const t of tracks.values()) t.player.ontimeupdate=progress
  progress()
}
$('progress').oninput=()=>{
  const total=lead().duration
  if(!Number.isFinite(total)||!total) return
  setTransport(total*$('progress').value/1000)
  alignAll()
  progress()
}
function paintRange(input){
  input.style.setProperty('--value',100*input.value/input.max+'%')
}
let lastVolume=80
function updateMaster(){
  const value=Number($('master').value)
  if(value) lastVolume=value
  $('master-value').textContent=value+'%'
  $('master-mute').innerHTML=icon(value?'volume':'mute')
  $('master-mute').title=$('master-mute').ariaLabel=value?'Выключить звук':'Включить звук'
  paintRange($('master'))
}
$('master').oninput=()=>{updateMaster();applyGains()}
$('master-mute').onclick=()=>{
  $('master').value=Number($('master').value)?0:lastVolume
  $('master').oninput()
}
function changeMix(step){
  const list=state.playlists.filter(published)
  const index=list.findIndex(p=>p.id===current.id)
  const next=list[(index+step+list.length)%list.length]
  const resume=playing
  history.pushState(null,'','/playlists/'+next.id)
  openMix(next)
  if(resume) toggle(true)
}
$('prev').onclick=()=>changeMix(-1)
$('next').onclick=()=>changeMix(1)
function loadPlayer(){
  const key=location.pathname.split('/').pop()
  let mix=state.playlists.find(p=>p.id===key)
  const preview=new URLSearchParams(location.search).get('preview')
  if(key==='create'&&preview){
    const item=state.media.find(m=>m.id===preview)
    if(item) mix={title:item.title,layers:[{media_id:item.id,volume:60}]}
  }
  const missing=!mix&&(key!=='create'||!!preview)
  $('missing').hidden=!missing
  $('player').hidden=missing
  openMix(mix)
}
window.onpopstate=loadPlayer
window.playerDraft=()=>({
  layers:Array.from(tracks,([media_id,t])=>({media_id,volume:t.volume,muted:t.muted})),
  master:$('master').value
})
refresh().then(()=>{
  loadPlayer()
  const saved=consumeReturn()
  if(!saved?.draft||$('player').hidden) return
  tracks.forEach((_,key)=>remove(key))
  $('master').value=saved.draft.master
  for(const layer of saved.draft.layers){
    add(layer.media_id,layer.volume)
    if(tracks.has(layer.media_id)) tracks.get(layer.media_id).muted=layer.muted
  }
  render()
  if(saved.action==='save') save()
  if(saved.action==='upload') upload()
})
