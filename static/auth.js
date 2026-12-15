const destination=new URL(location.href).searchParams.get('next')||'/'
const allowed=/^\/(?:library|admin|create|authors\/[\w-]+|playlists\/[\w-]+)?(?:[?#].*)?$/
const returnPath=allowed.test(destination)?destination:'/'
$('account').hidden=true
function authTab(){
  const register=location.hash==='#register'
  $('register-tab').setAttribute('aria-current',register?'page':'false')
  $('login-tab').setAttribute('aria-current',register?'false':'page')
  $('auth-title').textContent=register?'Создать аккаунт':'Вход в MixFon'
  $('submit-auth').textContent=register?'Зарегистрироваться':'Войти'
  $('hint').hidden=$('repeat').hidden=!register
  $('confirmation').required=register
  $('confirmation').value=$('password').value=''
  $('password').autocomplete=register?'new-password':'current-password'
  $('auth-error').textContent=''
}
window.onhashchange=authTab
authTab()
$('auth-form').onsubmit=async event=>{
  event.preventDefault()
  const register=location.hash==='#register'
  const data=Object.fromEntries(new FormData(event.currentTarget))
  if(register&&data.password!==$('confirmation').value){
    $('auth-error').textContent='Пароли не совпадают'
    return
  }
  $('submit-auth').disabled=true
  try{
    await api('auth/'+(register?'register':'login'),data)
    location.replace(returnPath)
  }catch(error){
    $('auth-error').textContent=error.message
  }finally{
    $('submit-auth').disabled=false
  }
}
