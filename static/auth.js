const destination=new URL(location.href).searchParams.get('next')||'/'
const allowed=/^\/(?:library|admin|create|authors\/[\w-]+|playlists\/[\w-]+)?(?:[?#].*)?$/
const returnPath=allowed.test(destination)?destination:'/'
$('account').hidden=true
const screens={
  login:['Вход в MixFon','Войти'],
  register:['Создать аккаунт','Зарегистрироваться'],
  forgot:['Восстановление пароля','Запросить код'],
  reset:['Новый пароль','Сменить пароль']
}
const form=$('auth-form')
let mode,notice=''
function authTab(){
  const hash=location.hash.slice(1)
  mode=Object.hasOwn(screens,hash)?hash:'login'
  const register=mode==='register', reset=mode==='reset'
  const recovery=reset||mode==='forgot'
  $('auth-tabs').hidden=recovery
  $('back-login').hidden=!recovery
  $('register-tab').setAttribute('aria-current',register?'page':'false')
  $('login-tab').setAttribute('aria-current',register?'false':'page')
  $('auth-title').textContent=screens[mode][0]
  $('submit-auth').textContent=screens[mode][1]
  $('forgot-link').hidden=mode!=='login'
  $('code-link').hidden=mode!=='forgot'
  $('again-link').hidden=!reset
  $('hint').hidden=!register
  $('password-label').textContent=reset?'Новый пароль':'Пароль'
  $('password').autocomplete=register||reset?'new-password':'current-password'
  for(const [key,show] of Object.entries({name:!recovery,email:register||recovery,code:reset,
    password:mode!=='forgot',confirmation:register||reset})){
    const input=form.elements.namedItem(key)
    input.disabled=input.parentElement.hidden=!show
  }
  $('confirmation').value=$('password').value=form.elements.code.value=''
  const info=mode==='forgot'?'Укажите почту, с которой регистрировались. Администратор вручную отправит код после обработки заявки.':
    reset?'Код действует 30 минут с момента выдачи. Новый пароль должен содержать не менее 8 символов.':''
  $('recovery-hint').textContent=[notice,info].filter(Boolean).join(' ')
  $('recovery-hint').hidden=!$('recovery-hint').textContent
  notice=''
  $('auth-error').textContent=''
}
window.onhashchange=authTab
authTab()
form.onsubmit=async event=>{
  event.preventDefault()
  const data=Object.fromEntries(new FormData(form))
  if(!$('confirmation').disabled&&data.password!==$('confirmation').value){
    $('auth-error').textContent='Пароли не совпадают'
    return
  }
  const action=mode
  $('submit-auth').disabled=true
  try{
    const result=await api('auth/'+action,data)
    if(action==='forgot'){
      notice=result.message
      location.hash='reset'
    }else if(action==='reset'){
      notice='Пароль изменён. Войдите с новым паролем.'
      location.replace('#login')
    }else location.replace(returnPath)
  }catch(error){
    $('auth-error').textContent=error.message
  }finally{
    $('submit-auth').disabled=false
  }
}
