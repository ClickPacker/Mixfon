const grid=$('cards')
function empty(message,action){
  const box=element('div','empty')
  box.append(element('h2','',message))
  if(action) box.append(action)
  grid.replaceChildren(box)
}
function card(p,personal=false){
  const item=element('article','card')
  const url='/playlists/'+p.id
  const cover=link('',url,'cover')
  cover.style.backgroundImage='url('+artwork(p)+')'
  cover.ariaLabel='Открыть '+p.title
  cover.innerHTML='<span>'+icon('sound')+p.layers.length+'</span><i>'+icon('play')+'</i>'
  videoBackground(cover,p)
  const caption=element('div','caption')
  const info=element('div')
  info.append(link(p.title,url,'card-title'))
  if(personal){
    info.append(element('small','',(p.public?'Публичный':'Приватный')+' · '+statuses[p.status]))
    if(p.reason) info.append(element('small','reason',p.reason))
  }else info.append(authorLink(p))
  caption.append(info)
  if(published(p)) caption.append(favoriteButton(p,()=>{
    if(location.pathname==='/library') renderLibrary()
  }))
  item.append(cover,caption)
  return item
}
function tabs(options,active,select){
  $('filters').replaceChildren()
  for(const [key,text] of options){
    const tab=button(text,()=>select(key))
    tab.setAttribute('aria-pressed',String(active===key))
    $('filters').append(tab)
  }
}
function renderLibrary(){
  if(!state.user.id){
    empty('Войдите, чтобы увидеть свои плейлисты',button('Войти',()=>login(),'primary'))
    return
  }
  $('profile').href='/authors/'+state.user.id
  $('profile').hidden=false
  const saved=location.hash==='#favorites'
  const mine=state.playlists.filter(p=>p.owner_id===state.user.id)
  const favorites=state.playlists.filter(p=>published(p)&&p.favorite)
  tabs([['mine','Созданные · '+mine.length],['favorites','Избранное · '+favorites.length]],
       saved?'favorites':'mine',key=>location.hash=key)
  grid.replaceChildren(...(saved?favorites:mine).map(p=>card(p,!saved)))
  if(!grid.children.length){
    if(saved) empty('Здесь будут плейлисты, которые вы отметили сердцем',link('Найти плейлисты','/','primary'))
    else empty('У вас пока нет плейлистов',link('Создать первый','/create','primary'))
  }
}
function renderNotifications(){
  const box=$('notices')
  const own=item=>item.owner_id===state.user.id
  const items=[...state.media.filter(own),...state.playlists.filter(own)]
  box.replaceChildren()
  if(!items.length){
    const placeholder=element('div','empty')
    placeholder.append(element('h2','','Уведомлений пока нет'),
      element('small','','Здесь появятся результаты проверки ваших файлов и плейлистов.'))
    box.append(placeholder)
    return
  }
  const labels={rejected:'Отклонено',pending:'На проверке',approved:'Одобрено'}
  for(const status of Object.keys(labels)){
    for(const item of items){
      if(item.status!==status) continue
      const href=item.kind?'/create?preview='+item.id:'/playlists/'+item.id
      const entry=link('',href,'notice')
      const symbol=element('span','notice-icon')
      symbol.innerHTML=icon(item.kind||'list')
      const info=element('div')
      info.append(element('small','',kinds[item.kind]||'Плейлист'),element('strong','',item.title))
      if(item.reason) info.append(element('small','reason',item.reason))
      const badge=element('small','notice-status '+status,labels[status])
      entry.append(symbol,info,badge)
      box.append(entry)
    }
  }
}
function renderAuthor(){
  const id=location.pathname.split('/').pop()
  const items=state.playlists.filter(p=>p.owner_id===id&&published(p))
  const name=items[0]?.author||(state.user.id===id?state.user.name:'')
  $('author-name').textContent=name||'Автор недоступен'
  $('initial').textContent=name[0]?.toUpperCase()||'?'
  document.title=$('author-name').textContent+' · MixFon'
  const own=state.user.id===id
  $('profile-label').textContent=own?'Мой профиль':'Автор'
  $('public-title').hidden=own
  $('filters').hidden=$('logout').hidden=!own
  const notifications=own&&location.hash==='#notifications'
  $('notices').hidden=!notifications
  grid.hidden=notifications
  if(own){
    tabs([['public','Публичные плейлисты'],['notifications','Уведомления']],
      notifications?'notifications':'public',key=>location.hash=key)
    $('logout').onclick=async()=>{await api('logout',{});location.replace('/')}
  }
  if(notifications) return renderNotifications()
  grid.replaceChildren(...items.map(p=>card(p)))
  if(!items.length) empty('Нет открытых плейлистов',link('Перейти в обзор','/'))
}
function feed(){
  const items=state.playlists.filter(published)
  const locations={
    beach:'Волны накатывают на белый песок. Над водой звучат гитара и маримба.',
    woodland:'Солнечные лучи пробиваются сквозь сосны. За пением птиц слышен ручей.',
    festival:'Фейерверки расцветают в ночном небе под звуки фанка и возгласы толпы.',
    metropolis:'Зажигаются окна небоскрёбов. Саксофон звучит сквозь шум машин и лёгкий дождь.',
    mountains:'Облака плывут между снежными вершинами. Ветер, тихое пиано и треск костра.'
  }
  const picks=Object.keys(locations).map(id=>items.find(p=>p.id===id&&p.owner_id==='editor')).filter(Boolean)
  const community=items.filter(p=>p.owner_id!=='editor')
  let index=0, filter='all'
  function renderCards(){
    const query=$('query').value.trim().toLowerCase()
    const matches=[...picks,...community].filter(p=>{
      if(!query&&p===picks[index]&&filter==='all') return false
      const media=mediaFor(p)
      if(filter==='people'&&p.owner_id==='editor') return false
      if(['music','video','sound'].includes(filter)&&!media.some(m=>m.kind===filter)) return false
      return [p.title,p.author,...media.flatMap(m=>[m.title,...m.tags])].join(' ').toLowerCase().includes(query)
    })
    grid.replaceChildren(...matches.map(p=>card(p)))
    if(!matches.length) empty(filter==='people'&&!community.length?'Пользователи ещё не опубликовали плейлисты':'Ничего не найдено')
  }
  function feature(step){
    if(!picks.length) return
    index=(index+step+picks.length)%picks.length
    const p=picks[index]
    $('featured').hidden=false
    $('featured').style.backgroundImage='url('+artwork(p)+')'
    videoBackground($('featured'),p)
    $('feature-title').textContent=p.title
    $('location-index').textContent='Локации MixFon · '+(index+1)+' / '+picks.length
    $('feature-tracks').textContent=locations[p.id]
    $('feature-open').href='/playlists/'+p.id
    $('featured').querySelector('.heart')?.remove()
    $('featured').querySelector('.bar').append(favoriteButton(p,renderCards))
    renderCards()
  }
  function select(key){
    filter=key
    tabs([['all','Все'],['people','От пользователей'],['music','Музыка'],['sound','Звуки'],['video','С видео']],filter,select)
    renderCards()
  }
  $('back').onclick=()=>feature(-1)
  $('forward').onclick=()=>feature(1)
  $('query').oninput=renderCards
  feature(0)
  select('all')
}
refresh().then(()=>{
  consumeReturn()
  if(location.pathname==='/library'){
    window.onhashchange=renderLibrary
    renderLibrary()
  }else if($('author-name')){
    window.onhashchange=async()=>{
      if(location.hash==='#notifications') await refresh()
      renderAuthor()
    }
    renderAuthor()
  }else feed()
})
