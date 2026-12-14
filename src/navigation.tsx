import { useEffect, useRef, useState, type ReactNode } from 'react'

type Section = 'play' | 'learn' | 'reference' | 'settings' | 'news' | 'admin'
const sections = [{id:'play',text:'Играть',icon:'cards'},{id:'learn',text:'Обучение',icon:'book'},{id:'reference',text:'Памятка',icon:'reference'}] as const
const icons:Record<string,ReactNode> = {
  reference:<><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h4"/></>,
  cards:<><rect x="7" y="3" width="12" height="16" rx="2"/><path d="M5 7H4v14h11v-1m-2-12 2 3-2 3-2-3z"/></>,
  book:<path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1zm0 0v15"/>,
  profile:<><circle cx="12" cy="8" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></>,
  settings:<><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></>,
  news:<><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8m-8 5h8"/></>,
  admin:<path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6zM9 12l2 2 4-4"/>,
}
function NavIcon({name}:{name:string}) {
  return <svg className="nav-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>
}

export function Navigation({ active, home, go, profile, avatar, name, admin }: {
  active: Section | 'account' | null
  home: () => void
  go: (section: Section) => void
  profile: () => void
  avatar: ReactNode
  name?: string
  admin: boolean
}) {
  const [open,setOpen]=useState(false)
  const menu=useRef<HTMLDivElement>(null)
  const toggle=useRef<HTMLButtonElement>(null)
  const accountActive=active==='account'||active==='settings'||active==='news'||active==='admin'
  useEffect(()=>{
    if(!open)return
    function outside(event:PointerEvent){if(!menu.current?.contains(event.target as Node))setOpen(false)}
    function escape(event:KeyboardEvent){
      if(event.key!=='Escape')return
      setOpen(false)
      toggle.current?.focus()
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}
  },[open])
  function choose(action:()=>void) {
    setOpen(false)
    action()
  }
  function item(id:Section,text:string,icon:string,className?:string) {
    return <button key={id} className={className} aria-current={active===id?'page':undefined} onClick={()=>choose(()=>go(id))}><NavIcon name={icon}/>{text}</button>
  }
  return <header className="app-header compact-header account-header"><div className="header-inner">
    <button className="brand" aria-label="Главное меню" onClick={()=>choose(home)}><span className="brand-logo" aria-hidden="true">♠</span><span>Покер с нуля</span></button>
    <nav className="top-sections" aria-label="Основные разделы">{sections.map(({id,text,icon})=>item(id,text,icon))}</nav>
    <div className="header-controls">
      <div className="account-menu" ref={menu}>
        <button ref={toggle} className="profile-link account-toggle" data-current={accountActive}
          aria-label="Меню аккаунта" aria-expanded={open} aria-controls={open?'account-options':undefined} onClick={()=>setOpen(value=>!value)}>
          <span className="profile-avatar" aria-hidden="true">{avatar}</span>
          <span className="top-balance">{name??'Профиль'}</span><svg className="nav-icon account-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        {open&&<nav id="account-options" aria-label="Меню аккаунта">
          <button aria-current={active==='account'?'page':undefined} onClick={()=>choose(profile)}><NavIcon name="profile"/>Профиль</button>
          {item('settings','Настройки','settings')}
          {item('news','Что нового','news')}
          {admin&&item('admin','Управление игрой','admin')}
        </nav>}
      </div>
    </div>
  </div></header>
}
