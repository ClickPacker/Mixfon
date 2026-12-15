let current, playing=false
const tracks=new Map()
const film=$('film')
function fade(track){
  cancelAnimationFrame(track.frame)
  const start=performance.now(), from=track.player.volume
  const to=playing&&!track.muted?track.volume*Number($('master').value)/10000:0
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
  if(video) film.poster=['0','1'].includes(key)?'/static/media/'+key+'.jpg':''
  player.src='/api/media/'+key
  const track={item,volume,player}
  tracks.set(key,track)
  if(resume&&!playing) toggle(true)
  else sync(track)
}
function render(){
  updateTransport()
  $('layers').replaceChildren()
  let tracksIndex=0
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
    el.style.setProperty('--tone',['#ffa087','#9bcde8','#f1c276','#afabfa','#87dbb2'][tracksIndex++%5])
    $('layers').append(el)
  }
  if(!tracks.size) $('layers').append('Добавьте музыку, звуки или видео')
}
function openMix(mix){
  toggle(false)
  tracks.forEach((_,id)=>remove(id))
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
function save(){
  if(!state.user.id) return login('save')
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
    history.replaceState(null,'','/playlists/'+id)
    heading()
    updateTransport()
    $('modal').close()
    notify('Плейлист отправлен на проверку')
  })
}
$('save').onclick=save

function heading(){
  $('title').textContent=current?.title||'Новый микс'
  document.title=$('title').textContent+' · MixFon'
  $('byline').replaceChildren()
  $('bookmark').replaceChildren()
  const own=current?.owner_id===state.user.id
  if(current?.author) $('byline').append(authorLink(current))
  if(own) $('byline').append(element('small','',[statuses[current.status],current.reason].filter(Boolean).join(' · ')))
  if(current&&published(current)) $('bookmark').append(favoriteButton(current))
  $('save').innerHTML=icon('save')
  $('save').append(current?.author&&!own?'Сохранить копию':'Сохранить')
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
  $('elapsed').textContent=clock(player?.currentTime||0)
  $('duration').textContent=clock(total)
  $('progress').disabled=!total
  $('progress').value=total?1000*player.currentTime/total:0
}
function updateTransport(){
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
  $('stage').style.backgroundImage=$('art').style.backgroundImage='url('+artwork(current)+')'
  $('status').textContent=playing?'Воспроизведение':tracks.size?'Готово к запуску':'Добавьте дорожку'
  for(const t of tracks.values()) t.player.ontimeupdate=t.player.onloadedmetadata=progress
  progress()
}
$('progress').oninput=()=>{
  const seconds=lead().duration*$('progress').value/1000
  for(const {player} of tracks.values()){
    if(Number.isFinite(player.duration)&&player.duration) player.currentTime=seconds%player.duration
  }
  progress()
}
$('master').oninput=()=>tracks.forEach(fade)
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
