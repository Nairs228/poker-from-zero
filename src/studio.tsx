import { useEffect, useState, type ReactNode } from 'react'

export function useMotionPreference() {
  const [motion,setMotion] = useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(()=>{
    const preference=matchMedia('(prefers-reduced-motion: reduce)')
    const update=()=>setMotion(!preference.matches)
    preference.addEventListener('change',update)
    return ()=>preference.removeEventListener('change',update)
  },[])
  return motion
}

export function ChipArt() {
  return <div className="chip-art" aria-hidden="true">
    <i className="chip-orbit"/><i className="chip-orbit chip-orbit-inner"/>
    <div className="art-chip art-chip-back"><div>♦</div></div>
    <div className="art-chip art-chip-front"><div>♠</div></div>
    <span className="art-spark art-spark-left">✦</span><span className="art-spark art-spark-right">✦</span>
  </div>
}

export function TableDisclosure({title,children}:{title:string;children:ReactNode}) {
  const [open,setOpen]=useState(()=>matchMedia('(min-width: 721px)').matches)
  return <details className="table-disclosure" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>{children}
  </details>
}
