let current, playing=false, category='music'
const tracks=new Map()
const active={music:null,video:null}
function queue(kind){
  return [...tracks.values()].filter(t=>t.item.kind===kind)
}
function isActive(t){
  return t.item.kind==='sound'||active[t.item.kind]===t
}
function fade(track,ms=250){
  cancelAnimationFrame(track.frame)
  const start=performance.now(), from=track.player.volume
  const to=playing&&isActive(track)&&!track.muted?track.volume*Number($('master').value)/10000:0
  function step(now){
    const t=document.hidden?1:Math.min(1,(now-start)/ms)
    track.player.volume=Math.min(1,Math.max(0,from+(to-from)*t))
    if(t<1) track.frame=requestAnimationFrame(step)
    else if(!playing) track.player.pause()
  }
  if(document.hidden) step(start)
  else track.frame=requestAnimationFrame(step)
}
function sync(t){
  if(!isActive(t)) return
  if(playing) t.player.play().catch(error=>{
    if(error.name==='AbortError') return
    if(dissolve?.to===t) finishDissolve()
    notify('Не удалось воспроизвести «'+t.item.title+'»')
  })
  if(dissolve?.to!==t||dissolve.animation||!playing) fade(t)
}
function toggle(value){
  playing=value && tracks.size>0
  tracks.forEach(sync)
  if(dissolve){
    if(!playing) fade(dissolve.from)
    startDissolve()
  }
  updateStatus()
  $('play').innerHTML=icon(playing?'pause':'play')
  $('play').ariaLabel=playing?'Пауза':'Воспроизвести'
  $('stage-play').innerHTML=$('play').innerHTML
  $('stage-play').ariaLabel=$('play').ariaLabel
}
$('play').onclick=()=>tracks.size?toggle(!playing):catalog(category)
$('stage-play').onclick=$('play').onclick

function nextTrack(t){
  const list=queue(t.item.kind)
  return list[(list.indexOf(t)+1)%list.length]
}
const transitionSeconds=0.85
let dissolve=null

function rewind(t){
  cancelAnimationFrame(t.frame)
  t.player.pause()
  t.player.volume=0
  if(t.item.kind==='video') t.player.hidden=true
  t.player.currentTime=0
  t.completed=0
}
function finishDissolve(){
  if(!dissolve) return
  const {from,to,animation}=dissolve
  dissolve=null
  if(animation){
    animation.onfinish=null
    animation.cancel()
  }
  to.player.classList.remove('incoming')
  rewind(from)
}
function transitionLength(t){
  const length=t.seconds||t.player.duration
  return length>0?Math.min(transitionSeconds,length/3):transitionSeconds
}
function startDissolve(){
  if(!dissolve||dissolve.animation) return
  const {from,to,seconds}=dissolve
  const video=to.player
  if(video.readyState<video.HAVE_CURRENT_DATA||video.seeking||(playing&&video.paused)) return
  const ms=1000*Math.min(seconds,transitionLength(to))
  // Keep the bottom layer opaque so the poster cannot flash between frames.
  const animation=video.animate([{opacity:0},{opacity:1}],{duration:ms,easing:'ease-in-out',fill:'forwards'})
  dissolve.animation=animation
  animation.onfinish=finishDissolve
  fade(from,ms)
  fade(to,ms)
}
function selectTrack(t,seconds=transitionSeconds){
  const kind=t.item.kind, old=active[kind]
  if(kind==='video') finishDissolve()
  if(kind==='video'&&old&&old!==t&&seconds>0&&
     old.player.readyState>=old.player.HAVE_CURRENT_DATA&&!t.player.error){
    dissolve={from:old,to:t,seconds}
    t.player.classList.add('incoming')
    t.player.preload='auto'
  }else if(old) rewind(old)
  active[kind]=t
  if(kind==='video') t.player.hidden=false
  sync(t)
  if(kind==='video') startDissolve()
  updateTransport()
}
function elapsed(t){
  return t.completed+t.player.currentTime
}
// Count only played media time, including full repeats of a short video.
function checkTime(t){
  if(!isActive(t)) return
  if(t.item.kind==='video'){
    const remaining=(t.seconds||t.player.duration)-elapsed(t)
    const next=nextTrack(t)
    if(next!==t&&playing&&!t.player.seeking&&!dissolve){
      if(remaining<=4) next.player.preload='auto'
      const overlap=Math.min(transitionLength(t),transitionLength(next))
      if(remaining>0&&remaining<=overlap) return selectTrack(next,Math.max(remaining,overlap/2))
    }
    if(t.seconds&&remaining<=0) return selectTrack(next)
  }
  if(lead()===t) progress()
}
function ended(t){
  if(!isActive(t)||!t.player.ended) return
  if(t.seconds && elapsed(t)<t.seconds && t.player.currentTime>0){
    t.completed+=t.player.currentTime
    t.player.currentTime=0
    sync(t)
  }else selectTrack(nextTrack(t))
}
function clearTracks(){
  finishDissolve()
  toggle(false)
  active.video=active.music=null
  tracks.forEach((_,key)=>remove(key))
}
function remove(key){
  const t=tracks.get(key), kind=t.item.kind
  if(dissolve?.from===t||dissolve?.to===t) finishDissolve()
  if(active[kind]===t){
    const next=nextTrack(t)
    if(next!==t) selectTrack(next,0)
    else active[kind]=null
  }
  cancelAnimationFrame(t.frame)
  t.player.ontimeupdate=t.player.onloadedmetadata=t.player.onended=null
  t.player.onplaying=t.player.onloadeddata=t.player.onseeked=t.player.onerror=null
  t.player.pause()
  t.player.removeAttribute('src')
  t.player.load()
  t.player.remove()
  tracks.delete(key)
  if(!tracks.size) toggle(false)
}
function add(key,volume=50,seconds){
  const item=state.media.find(m=>m.id===key)
  if(!item||tracks.has(key)) return
  if(tracks.size>=12) return notify('В миксе уже 12 слоёв')
  const video=item.kind==='video'
  const player=video?document.createElement('video'):new Audio()
  const t={item,volume,player,seconds,completed:0}
  tracks.set(key,t)
  if(item.kind!=='sound'&&!active[item.kind]) active[item.kind]=t
  player.loop=item.kind==='sound'
  player.volume=0
  player.preload='metadata'
  if(video){
    player.playsInline=true
    player.onplaying=player.onloadeddata=player.onseeked=startDissolve
    player.onerror=()=>{if(dissolve?.to===t) finishDissolve()}
    player.hidden=!isActive(t)
    player.poster=item.poster||(['0','1'].includes(key)?'/static/media/'+key+'.jpg':'')
    if(!player.poster) player.preload='auto'
    $('stage').prepend(player)
  }
  player.ontimeupdate=player.onloadedmetadata=()=>checkTime(t)
  if(!player.loop) player.onended=()=>ended(t)
  player.src='/api/media/'+key
  sync(t)
}
function move(t,step){
  const list=queue(category)
  const other=list[list.indexOf(t)+step]
  const order=[...tracks.values()]
  const i=order.indexOf(t), j=order.indexOf(other)
  order[i]=other
  order[j]=t
  tracks.clear()
  for(const track of order) tracks.set(track.item.id,track)
  const first=queue(category)[0]
  if(!playing && !elapsed(active[category]) && active[category]!==first) selectTrack(first)
  render()
}
function durationControl(t){
  const label=element('label','video-time','Показывать')
  const input=document.createElement('input')
  Object.assign(input,{type:'number',min:1,max:86400,placeholder:'Целиком',value:t.seconds??''})
  input.ariaLabel='Время показа «'+t.item.title+'» в секундах'
  input.onchange=()=>{
    if(!input.validity.valid){
      input.value=t.seconds??''
      return notify('Укажите целое число от 1 до 86 400 секунд или оставьте поле пустым')
    }
    t.seconds=input.valueAsNumber||undefined
    if(!t.seconds) t.completed=0
    checkTime(t)
    updateActions()
  }
  label.append(input,'сек.')
  return label
}
const categoriesBar=$('categories')
for(const tab of categoriesBar.children) tab.onclick=()=>{
  category=tab.dataset.kind
  render()
  $('layers').scrollTop=0
}
const musicSources={bassa:'1100840',garden:'1500081',funk:'1900023',jazz:'1100137',dreams:'1500027'}
function renderCredits(){
  const credits=$('credits'), list=credits.querySelector('div')
  list.replaceChildren()
  for(const {item} of tracks.values()){
    const id=musicSources[item.id]
    let source
    if(id) source=link('Kevin MacLeod — '+item.title,'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN'+id)
    else if(item.id==='crowd') source=link('Thimblerig — Crowd Scene, Cheering','https://freesound.org/people/Thimblerig/sounds/702597/')
    else continue
    source.target='_blank'
    source.rel='noopener'
    list.append(source)
  }
  credits.hidden=!list.children.length
}
function render(){
  renderCredits()
  updateActions()
  for(const tab of categoriesBar.children){
    tab.setAttribute('aria-pressed',String(category===tab.dataset.kind))
    tab.querySelector('span').textContent=queue(tab.dataset.kind).length
  }
  $('queue-hint').textContent=category==='sound'?'Все звуки играют одновременно с музыкой.':'По порядку, затем снова с начала.'
  $('layers').replaceChildren()
  const list=queue(category)
  list.forEach((t,index)=>{
    const key=t.item.id
    const el=element('div','layer')
    const row=element('div','track')
    const mute=button('',null,'sound')
    row.append(mute)
    if(category==='sound') row.append(element('span','',t.item.title))
    else {
      const title=button(t.item.title,()=>selectTrack(t),'track-name')
      title.title='Выбрать «'+t.item.title+'»'
      row.append(title)
      if(list.length>1){
        for(const step of [-1,1]){
          const arrow=button(step<0?'↑':'↓',()=>move(t,step))
          arrow.title=arrow.ariaLabel=(step<0?'Выше':'Ниже')+' в очереди — '+t.item.title
          arrow.disabled=!list[index+step]
          row.append(arrow)
        }
      }
    }
    const close=button('',()=>{remove(key);render()})
    close.innerHTML=icon('close')
    close.title=close.ariaLabel='Убрать «'+t.item.title+'»'
    row.append(close)
    el.append(row)
    const level=element('div','level')
    level.innerHTML='<input type="range" min="0" max="100"><span></span>'
    el.append(level)
    const slider=level.querySelector('input')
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
    slider.oninput=()=>{t.muted=false;t.volume=+slider.value;fade(t);update();updateActions()}
    mute.onclick=()=>{
      t.muted=t.volume>0&&!t.muted
      if(!t.volume) t.volume=50
      fade(t)
      update()
      updateActions()
    }
    update()
    el.style.setProperty('--tone',['#ffa087','#9bcde8','#f1c276','#afabfa','#87dbb2'][index%5])
    if(category==='video') el.append(durationControl(t))
    $('layers').append(el)
  })
  if(!list.length){
    const empty=element('div','empty-tracks')
    empty.append(button({music:'Добавить музыку',video:'Добавить видео',sound:'Добавить звуки'}[category],
      ()=>$('add').click(),'outline'))
    $('layers').append(empty)
  }
  updateTransport()
}
function openMix(mix){
  clearTracks()
  $('saved-message').hidden=true
  current=mix
  heading()
  mix?.layers.forEach(l=>add(l.media_id,l.volume,l.video_seconds))
  category=active.music?'music':active.video?'video':tracks.size?'sound':'music'
  render()
  $('modal').close()
}
$('screen').onclick=async()=>{
  if(document.fullscreenElement) return document.exitFullscreen()
  await $('stage').requestFullscreen()
}
$('add-video').onclick=async()=>{await refresh();catalog('video')}
function categories(){
  return Object.entries(kinds).map(([v,k])=>`<option value="${v}">${k}</option>`).join('')
}
function catalog(kind){
  const box=modal('Каталог',`<input id="search" placeholder="Название или тег"><select id="kind"><option value="">Все категории</option>${categories()}</select><div id="results"></div>`)
  $('kind').value=kind
  function filter(){
    $('results').replaceChildren()
    for(const m of state.media){
      if(m.status!=='approved'&&!(m.owner_id===state.user.id&&m.status==='pending')) continue
      if($('kind').value && $('kind').value!==m.kind) continue
      if(![m.title,...m.tags].join(' ').toLowerCase().includes($('search').value.toLowerCase())) continue
      const b=button(tracks.has(m.id)?'В миксе':'+ Добавить',()=>{add(m.id);category=m.kind;render();$('modal').close()})
      b.disabled=tracks.has(m.id)
      $('results').append(row(m.title,[kinds[m.kind],...m.tags,m.status==='pending'?'На проверке':''].filter(Boolean).join(' · '),b))
    }
    if(!$('results').children.length) $('results').append('Ничего не найдено')
  }
  $('search').oninput=$('kind').onchange=filter
  filter()
  box.append(button('Загрузить файл',()=>upload($('kind').value),'outline'))
}
$('add').onclick=async()=>{await refresh();catalog(category)}
function upload(kind=category){
  if(!state.user.id) return login('upload')
  modal('Загрузить файл',`<form><input name="title" placeholder="Название" required maxlength="80"><select name="kind">${categories()}</select><input name="tags" placeholder="Теги через запятую"><input id="file" type="file" required accept=".mp3,.ogg,.wav,.mp4,.webm"><small>MP3, OGG, WAV, MP4 или WebM до 100 МБ. Файл отправится на проверку.</small><button class="primary">Загрузить и добавить</button></form>`)
  $('content').querySelector('select').value=kind||category
  bind(async data=>{
    const key=await api('media?'+new URLSearchParams(data),$('file').files[0])
    await refresh()
    add(key);category=data.kind;render();$('modal').close()
    notify('Файл отправлен на проверку')
  })
}
function mixLayers(){
  return Array.from(tracks,([media_id,t])=>({media_id,volume:t.muted?0:t.volume,video_seconds:t.seconds}))
}
function ownMix(){
  return !!current?.id&&current.owner_id===state.user.id
}
function changed(){
  const initial=current?.layers||[]
  return initial.length!==tracks.size||mixLayers().some((l,i)=>
    l.media_id!==initial[i].media_id||l.volume!==initial[i].volume||l.video_seconds!==initial[i].video_seconds)
}
function saveAction(){
  if(ownMix()) return changed()?['save','Сохранить изменения']:['edit','Изменить плейлист']
  return current?.author?['copy','Сохранить копию']:['save','Сохранить плейлист']
}
function updateActions(){
  const dirty=changed()
  $('changes').hidden=!dirty
  $('reset').title=current?'Восстановить дорожки и их настройки':'Убрать все дорожки'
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
  return active.music||active.video||queue('sound')[0]
}
function clock(seconds){
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}
function progress(){
  const t=lead()
  const total=Number.isFinite(t?.player.duration)?t.seconds||t.player.duration:0
  const position=t?elapsed(t):0
  $('elapsed').textContent=clock(position)
  $('duration').textContent=clock(total)
  $('progress').disabled=!total
  $('progress').value=total?1000*position/total:0
  paintRange($('progress'))
}
function updateStatus(){
  $('status').textContent=playing?'Воспроизведение':tracks.size?'На паузе':'Добавьте дорожку'
}
function updateTransport(){
  updateMaster()
  const {music,video}=active
  const list=queue(category)
  Array.from($('layers').children).forEach((row,i)=>{
    row.classList.toggle('current',!!list[i]&&list[i]===active[category])
  })
  $('visual').textContent=video?.item.title||'Обложка плейлиста'
  $('track-title').textContent=music?.item.title||$('title').textContent
  const image=artwork({id:current?.id,layers:mixLayers()})
  $('art').style.backgroundImage='url('+image+')'
  $('stage').style.backgroundImage=video?'none':$('art').style.backgroundImage
  updateStatus()
  progress()
}
$('progress').oninput=()=>{
  const t=lead()
  if(t.item.kind==='video') finishDissolve()
  const seconds=(t.seconds||t.player.duration)*$('progress').value/1000
  const position=t.seconds?seconds%t.player.duration:seconds
  t.completed=seconds-position
  t.player.currentTime=position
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
$('master').oninput=()=>{updateMaster();tracks.forEach(t=>fade(t))}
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
  layers:Array.from(tracks,([media_id,t])=>({media_id,volume:t.volume,muted:t.muted,video_seconds:t.seconds})),
  category,master:$('master').value
})
refresh().then(()=>{
  loadPlayer()
  const saved=consumeReturn()
  if(!saved?.draft||$('player').hidden) return
  clearTracks()
  $('master').value=saved.draft.master
  for(const layer of saved.draft.layers){
    add(layer.media_id,layer.volume,layer.video_seconds)
    if(tracks.has(layer.media_id)) tracks.get(layer.media_id).muted=layer.muted
  }
  category=saved.draft.category||category
  render()
  if(saved.action==='save') save()
  if(saved.action==='upload') upload()
})
