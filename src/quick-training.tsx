import { useState } from 'react'
import { readLocal, writeLocal } from './client.ts'

const problems=[
  {question:'Никто не поставил. Как передать ход, оставив карты?',cards:['A♠','7♥'],choices:['Чек','Колл','Фолд'],answer:0,why:'Чек передаёт ход без ставки. Ваши A♠ и 7♥ остаются в игре.'},
  {question:'Соперник поставил 20. Вы уже внесли 10. Сколько добавить для колла?',cards:['K♦','Q♣'],choices:['0','10','20'],answer:1,why:'Колл дополняет вашу ставку до ставки соперника. 20 − 10 = 10 фишек.'},
  {question:'У вас A♠ и 2♣. На столе A♦, 7♣, Q♥, 10♠ и 8♦. Какая пятёрка сильнее?',cards:['A♠','2♣','A♦','7♣','Q♥','10♠','8♦'],
    choices:['A♠ A♦ Q♥ 10♠ 8♦','A♠ A♦ Q♥ 7♣ 2♣','A♠ Q♥ 10♠ 8♦ 7♣'],answer:0,
    why:'A♠ и A♦ составляют пару. В лучшую пятёрку к ней добавляются три старшие карты: Q♥, 10♠ и 8♦.'},
]
export function QuickTraining({play, profile}:{play:()=>void;profile:string|null}) {
  const [day]=useState(()=>new Date().toLocaleDateString('sv-SE'))
  const key='poker-daily-'+(profile??'guest')
  const [done,setDone]=useState(()=>readLocal(key,'')===day)
  const dailyIndex=Number(day.replaceAll('-',''))%problems.length
  const [exercise,setExercise]=useState<{index:number;daily:boolean}|null>(null)
  const [answer,setAnswer]=useState<number|null>(null)
  const problem=exercise&&problems[exercise.index]
  function choose(index:number,daily:boolean){
    setExercise({index,daily})
    setAnswer(null)
  }
  return <section className="side-panel local-stack quick-training">
    <h2>Тренировка на один ход</h2>
    <div className="action-buttons">
      <button className="secondary" onClick={()=>choose(0,false)}>Начать тренировку</button>
      <button className="secondary" onClick={()=>choose(dailyIndex,true)}>Задача дня{done?' · решена':''}</button>
    </div>
    {problem&&exercise&&<>
      <h3>{problem.question}</h3>
      <div className="training-cards" aria-label="Карты задачи">{problem.cards.map(card=><span key={card}
        className={'card card-face '+(/[♥♦]/.test(card)?'red':'')}>{card}</span>)}</div>
      <div className="action-buttons">{problem.choices.map((choice,index)=><button key={choice} className="secondary" disabled={answer!==null} onClick={()=>{
        setAnswer(index)
        if(exercise.daily&&index===problem.answer){writeLocal(key,day);setDone(true)}
      }}>{choice}</button>)}</div>
      {answer!==null&&<div role="status"><strong>{answer===problem.answer?'Верно':'Попробуйте ещё раз'}</strong><p>{problem.why}</p></div>}
      {answer!==null&&<div className="action-buttons">
        <button className="secondary" onClick={()=>setAnswer(null)}>Повторить попытку</button>
        {!exercise.daily&&exercise.index<problems.length-1&&<button className="secondary" onClick={()=>choose(exercise.index+1,false)}>Следующая задача</button>}
        <button className="primary" onClick={play}>Сыграть раздачу с подсказками</button>
      </div>}
    </>}
  </section>
}
