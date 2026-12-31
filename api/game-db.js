// api/game-db.js
//
// 长地图（7 章）数据接口。地图布局在页面里，这里只管数据与鉴权。
//   game_steles / game_starts / game_links / game_config / game_claims
//
// 鉴权与站内一致：
//   读（state / problem）需要登录；写管理类（create/update/delete/place/unplace/
//   starts/link/config）需要 admin/root；solve / claim 需要登录。
// 判题：客户端先打真实 /api/submit，再由这里核对 userstats.states[pid] === 'passed'。

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { totalTokens } from '../lib/wallet.js';
import { spendTokens } from '../lib/token.js';
import { judge } from '../lib/submission.js';
import { getUserRating } from '../lib/userRating.js';
import { combineDimensions } from '../lib/difficulty-model.js';
import sanitizeHtml from 'sanitize-html';

const S='game_steles', ST='game_starts', L='game_links', C='game_config', K='game_claims', D='game_draw', PG='game_progress', IT='items';
// Singleton policy in the existing settings collection. Only listed usernames get
// active map-question ids cached in localStorage for the main submission-list shield.
const MAP_ANSWER_LOCK_ID='map:submission-answer-lock';
const cleanStroke=(st)=>{
  if(!st||typeof st!=='object'||!Array.isArray(st.p)) return null;
  const p=st.p.map(q=>Array.isArray(q)?[Number(q[0]),Number(q[1])]:null).filter(q=>q&&isFinite(q[0])&&isFinite(q[1])).slice(0,4000);
  if(p.length<2) return null;
  const style=['dirt','stone','plank','brick','sand','ice','cobble','wood','lava','gold','vine'].includes(st.s)?st.s:'dirt';
  const w=Math.max(0.25,Math.min(4,Math.round((Number(st.w)||0.5)*4)/4));
  return {p:p.map(q=>[Math.round(q[0]*10)/10,Math.round(q[1]*10)/10]),s:style,w:w};
};
const okCoord=(v)=>Number.isFinite(v)&&v>=0&&Math.abs(v*2-Math.round(v*2))<1e-9;
const manhattan=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const cleanIds=v=>(Array.isArray(v)?v:String(v||'').split(/[,\n]/)).map(s=>String(s).trim()).filter(Boolean).slice(0,6);
const cleanId=v=>String(v||'').trim().slice(0,24);
const starsOf=(solved,total)=>{ const t=total||0,n=solved||0; if(!t||n<=0) return 0; if(n>=t) return 3; return Math.min(2, Math.ceil(3*n/t)); };
const chapterOfX=x=>Math.floor(x/18)+1;
const DEFAULTS=[{x:1,y:5},{x:2,y:5},{x:1,y:6},{x:2,y:6}];

// 题面清洗：白名单 sanitize-html（允许排版/表格/图片/链接；去掉脚本、事件属性与危险协议）
const SANITIZE_OPTS = {
  allowedTags: ['p','br','div','span','b','strong','i','em','u','s','sub','sup','code','pre','blockquote','ul','ol','li','a','img','table','thead','tbody','tr','td','th','hr','h1','h2','h3','h4','h5','h6','details','summary'],
  allowedAttributes: { a: ['href','title'], img: ['src','alt','title','width','height'], td: ['colspan','rowspan'], th: ['colspan','rowspan'], '*': ['class','data-pid'] },
  allowedSchemes: ['http','https','mailto'],
  allowedSchemesByTag: { img: ['http','https','data'] },
  allowProtocolRelative: false,
  transformTags: { a: function (tagName, attribs) { return { tagName: tagName, attribs: Object.assign({}, attribs, { rel: 'noopener noreferrer' }) }; } }
};
function sanitizeStatement(html){
  return sanitizeHtml(String(html||'').slice(0, 20000), SANITIZE_OPTS);
}

async function handler(req,res){
  const db=await connectToDatabase();
  const steles=db.collection(S), startsCol=db.collection(ST), links=db.collection(L);
  const cfg=db.collection(C), claims=db.collection(K), stats=db.collection('userstats'), problems=db.collection('problems');
  const drawCol=db.collection(D);
  const progressCol=db.collection(PG);
  const itemsCol=db.collection(IT);

  // ── Energy 与日常任务 ──
  const ENERGY_ITEM='energy';
  const COST_NORMAL=1;        // 普通题首次通关
  const COST_GATE=3;          // 魔王题首次通关（通行证代清不扣）
  const ENERGY_PER_BUY=120;   // 每 50000 token 换 120
  const ENERGY_PRICE=50000;
  const DAILY_COL=db.collection('game_daily');
  const QUEST_DEFS=[
    {id:'freeEnergy', label:'Daily free energy', reward:'60 ENERGY', kind:'energy', amount:60},
    {id:'solve3',     label:'Solve 3 tasks',     reward:'10,000 TOKENS', kind:'token', amount:10000, target:3},
  ];
  function today(){ return new Date(Date.now()+8*3600*1000).toISOString().slice(0,10); } // HKT 日界
  async function energyOf(u){ return await itemCount(u,ENERGY_ITEM); }
  async function dailyDoc(u){
    const day=today();
    const d=await DAILY_COL.findOne({user:u,day});
    if(d) return d;
    await DAILY_COL.updateOne({user:u,day},{$setOnInsert:{user:u,day,solved:0,claimed:{}}},{upsert:true});
    return await DAILY_COL.findOne({user:u,day});
  }
  async function isGateStele(id){
    const g=await links.findOne(Object.assign({type:'gate',a:String(id)},mapMatch(MAP)),{projection:{_id:1}});
    return !!g;
  }
  const action=String(req.query.action||'');
  const body=(req.body&&typeof req.body==='object')?req.body:{};
  const MAP=String((req.query&&req.query.map)||body.map||'HA').toUpperCase();
  // 旧数据没有 map 字段 → 归入 HA
  const mapMatch=(M)=>M==='HA'?{$or:[{map:'HA'},{map:{$exists:false}}]}:{map:M};
  const json=(code,obj)=>res.status(code).json(obj);

  const user=await verifyToken(req).catch(()=>null);
  const isAdmin=!!user&&['admin','root'].includes(user.role);
  const who=user?.username||null;
  const needUser=()=>{ if(!user) { json(401,{ok:false,error:'SIGN IN REQUIRED'}); return false; } return true; };
  const needAdmin=()=>{ if(!isAdmin) { json(403,{ok:false,error:'ADMIN ONLY'}); return false; } return true; };

  async function startPoints(M){
    M=M||'HA';
    let d=await startsCol.findOne({key:M});
    // 兼容旧数据：早期起点只有 key:'default'
    if(!d && M==='HA') d=await startsCol.findOne({key:'default'});
    const pts=(d&&d.points&&d.points.length)?d.points:(M==='HA'?DEFAULTS:[]);
    if(!d) await startsCol.updateOne({key:M},{$set:{points:pts}},{upsert:true});
    return pts;
  }

  if(req.method==='GET'&&action==='state'){
    if(!needUser()) return;
    const [docs,pts,ls,cfgs,mine,me,drawDoc,progs,answerLockPolicy]=await Promise.all([
      steles.find(mapMatch(MAP),{projection:{_id:0}}).sort({createdAt:1}).toArray(),
      startPoints(MAP),
      links.find(mapMatch(MAP),{projection:{_id:0}}).toArray(),
      cfg.find(mapMatch(MAP),{projection:{_id:0}}).toArray(),
      claims.find(Object.assign({user:who},mapMatch(MAP)),{projection:{_id:0}}).toArray(),
      db.collection('users').findOne({username:who},{projection:{token:1,rating:1}}),
      drawCol.findOne({key:MAP},{projection:{_id:0,strokes:1}}),
      progressCol.find({user:who,map:MAP},{projection:{_id:0}}).toArray(),
      db.collection('settings').findOne({_id:MAP_ANSWER_LOCK_ID},{projection:{enabled:1,usernames:1}}),
    ]);
    const progMap=new Map((progs||[]).map(q=>[q.steleId,q]));
    docs.forEach(function(x){
      const p=progMap.get(x.id);
      x.cleared=(p&&Array.isArray(p.cleared))?p.cleared:[];
      x.passCleared=(p&&Array.isArray(p.passCleared))?p.passCleared:[];
      x.upsolved=(p&&Array.isArray(p.upsolved))?p.upsolved:[];
      x.solved=x.cleared.length;
    });
    let rating=0;
    try { const rr=await getUserRating(db,who); rating=Math.round(rr.rating||0); } catch(e) {}
    const seen=new Set();
    const chapters=cfgs.filter(c=>c.chapter>0).sort((a,b)=>a.chapter-b.chapter)
      .filter(c=>{ if(seen.has(c.chapter)) return false; seen.add(c.chapter); return true; })
      .map(c=>({ n:c.chapter, name:c.name||String(c.chapter), theme:c.theme||null }));
    // 商店报价（价格只在服务端算）
    let _starSum=0,_starMax=0;
    docs.forEach(function(st){
      const total=(st.problems||[]).length; if(!total) return;
      const pr=progs.filter(function(x){return x.steleId===st.id;})[0];
      const cl=(pr&&Array.isArray(pr.cleared))?pr.cleared:[];
      const stars=cl.length>=total?3:(cl.length?Math.min(2,Math.ceil(3*cl.length/total)):0);
      _starSum+=stars; _starMax+=3;
    });
    const _prog=_starMax?_starSum/_starMax:0;
    const _nowD=new Date();
    const _hourNow=_nowD.getHours()+_nowD.getMinutes()/60+_nowD.getSeconds()/3600;
    const _shop=await shopQuote(who,rating,_hourNow,_prog);

    const _energy=await energyOf(who);
    const _dd=await dailyDoc(who);
    const _quests=QUEST_DEFS.map(function(q){
      const claimed=!!(_dd.claimed&&_dd.claimed[q.id]);
      const prog=q.target?Math.min(q.target,_dd.solved||0):1;
      return { id:q.id, label:q.label, reward:q.reward, target:q.target||0, progress:prog,
        claimed:claimed, ready: !claimed && (q.target? (_dd.solved||0)>=q.target : true) };
    });
    const submissionAnswerLock=!!(answerLockPolicy && answerLockPolicy.enabled===true && Array.isArray(answerLockPolicy.usernames) && answerLockPolicy.usernames.includes(who));
    return json(200,{ok:true,map:MAP,chapters:chapters,steles:docs,starts:pts,links:ls,config:cfgs,claims:mine,
      submissionAnswerLock:submissionAnswerLock,
      draw:((drawDoc&&drawDoc.strokes)||[]),
      token: totalTokens(me && me.token), rating: rating, user:{username:who,role:user.role},
      energy:_energy, quests:_quests, daily:{day:_dd.day,solved:_dd.solved||0}, shop:_shop});
  }

  // 真题面
  if(req.method==='GET'&&action==='problem'){
    if(!needUser()) return;
    const id=String(req.query.id||'').trim().toUpperCase();
    if(!id) return json(400,{ok:false,error:'MISSING ID'});
    const p=await problems.findOne({id},{projection:{_id:0,id:1,name:1,statement:1,difficulty:1,tags:1,type:1}});
    if(!p) return json(404,{ok:false,error:'PROBLEM NOT FOUND'});
    return json(200,{ok:true,problem:{id:p.id,name:p.name||'',statement:sanitizeStatement(p.statement),difficulty:(combineDimensions(p.dimensions)!==null?combineDimensions(p.dimensions):(p.difficulty||0)),dimensions:p.dimensions||null,tags:p.tags||[],type:p.type||'text'}});
  }

  // MOxxFIyy 链式题：返回同组上一题的标准答案
  if(req.method==='GET'&&action==='prev-answer'){
    if(!needUser()) return;
    const id=String(req.query.id||'').trim().toUpperCase();
    const m=/^(MO\d{2})FI(\d{1,2})$/.exec(id);
    if(!m) return json(200,{ok:true,prev:null});
    const n=Number(m[2]);
    // 段首（序号 % 4 === 1，如 FI01/FI05/FI09…）没有前置题，不给上一题答案
    if(n<=1||n%4===1) return json(200,{ok:true,prev:null});
    const prevId=m[1]+'FI'+String(n-1).padStart(2,'0');
    const p=await problems.findOne({id:prevId},{projection:{_id:0,id:1,ans:1}});
    if(!p) return json(200,{ok:true,prev:null});
    return json(200,{ok:true,prev:{id:p.id,ans:String(p.ans||'')}});
  }

  if(req.method==='POST'&&action==='create'){
    if(!needAdmin()) return;
    const id=cleanId(body.id),pids=cleanIds(body.problems);
    const description=String(body.description||'').slice(0,4000);
    if(!id) return json(400,{ok:false,error:'ID REQUIRED'});
    if(!pids.length) return json(400,{ok:false,error:'AT LEAST ONE PROBLEM ID'});
    if(await steles.findOne({id})) return json(409,{ok:false,error:'ID '+id+' ALREADY EXISTS'});
    const doc={id,problems:pids,description,x:null,y:null,solved:0,cleared:[],createdAt:Date.now(),updatedAt:Date.now()};
    doc.map=MAP;
    await steles.insertOne(doc);
    return json(200,{ok:true,stele:doc});
  }
  if(req.method==='PATCH'&&action==='update'){
    if(!needAdmin()) return;
    const id=cleanId(body.id),set={updatedAt:Date.now()};
    if(body.problems!==undefined){const p=cleanIds(body.problems); if(!p.length) return json(400,{ok:false,error:'AT LEAST ONE PROBLEM ID'}); set.problems=p;}
    if(body.description!==undefined) set.description=String(body.description).slice(0,4000);
    if(body.solved!==undefined) set.solved=Math.max(0,Math.min(6,Number(body.solved)||0));
    const r=await steles.updateOne({id},{$set:set});
    return json(r.matchedCount?200:404,{ok:!!r.matchedCount});
  }
  // ── 手绘路（DRAW）──
  if(req.method==='GET'&&action==='draw'){
    if(!needUser()) return;
    const d=await drawCol.findOne({key:MAP},{projection:{_id:0,strokes:1}});
    return json(200,{ok:true,strokes:(d&&d.strokes)||[]});
  }
  if(req.method==='POST'&&action==='draw-add'){
    if(!needAdmin()) return;
    const add=(Array.isArray(body.strokes)?body.strokes:[]).map(function(st){
      const c=cleanStroke(st);
      if(!c) return null;
      const incoming=(st&&typeof st.id==='string')?st.id:'';
      const id=/^[A-Za-z0-9_-]{4,40}$/.test(incoming)?incoming:('s'+Date.now().toString(36)+Math.random().toString(36).slice(2,5));
      return Object.assign({id}, c);
    }).filter(Boolean);
    if(!add.length) return json(400,{ok:false,error:'NO STROKES'});
    await drawCol.updateOne({key:MAP},{$setOnInsert:{key:MAP},$push:{strokes:{$each:add}}},{upsert:true});
    const d=await drawCol.findOne({key:MAP},{projection:{_id:0,strokes:1}});
    return json(200,{ok:true,strokes:(d&&d.strokes)||[]});
  }
  if(req.method==='POST'&&action==='draw-replace'){
    if(!needAdmin()) return;
    const id=String(body.id||''), pts=Array.isArray(body.p)?body.p:[];
    if(!id||pts.length<2) return json(400,{ok:false,error:'BAD STROKE'});
    const d=await drawCol.findOne({key:MAP},{projection:{_id:0,strokes:1}});
    const list=((d&&d.strokes)||[]).map(function(st){
      return st.id===id?Object.assign({},st,{p:pts}):st;
    });
    await drawCol.updateOne({key:MAP},{$set:{strokes:list}},{upsert:true});
    return json(200,{ok:true,strokes:list});
  }

  if(req.method==='POST'&&action==='draw-undo'){
    if(!needAdmin()) return;
    const d=await drawCol.findOne({key:MAP});
    const list=((d&&d.strokes)||[]).slice();
    const id=body.id?String(body.id):'';
    let removed=0;
    if(id){
      const idx=list.findIndex(x=>x&&x.id===id);
      if(idx>=0){ list.splice(idx,1); removed=1; }
    } else {
      const n=Math.max(1,Math.min(20,Number(body.n)||1));
      removed=Math.min(n,list.length);
      list.splice(Math.max(0,list.length-n),n);   // 兼容旧请求
    }
    await drawCol.updateOne({key:MAP},{$set:{strokes:list}},{upsert:true});
    return json(200,{ok:true,removed:removed,strokes:list});
  }
  if(req.method==='POST'&&action==='draw-clear'){
    if(!needAdmin()) return;
    await drawCol.updateOne({key:MAP},{$set:{strokes:[]}},{upsert:true});
    return json(200,{ok:true,strokes:[]});
  }

  if(req.method==='DELETE'&&action==='delete'){
    if(!needAdmin()) return;
    const id=cleanId(body.id);
    await links.deleteMany({$or:[{a:id},{b:id}]});
    const r=await steles.deleteOne({id});
    return json(r.deletedCount?200:404,{ok:!!r.deletedCount});
  }
  if(req.method==='POST'&&action==='place'){
    if(!needAdmin()) return;
    const id=cleanId(body.id),tx=Number(body.x),ty=Number(body.y);
    if(!okCoord(tx)||!okCoord(ty)) return json(400,{ok:false,error:'BAD COORDS'});
    const doc=await steles.findOne({id});
    if(!doc) return json(404,{ok:false,error:'NOT FOUND'});
    if(doc.x!==null&&doc.x!==undefined) return json(409,{ok:false,error:'ALREADY PLACED'});
    const placed=await steles.find({x:{$ne:null}},{projection:{_id:0}}).toArray();
    const pts=await startPoints();
    if(placed.some(p=>p.x===tx&&p.y===ty)) return json(409,{ok:false,error:'TILE OCCUPIED'});
    if(!placed.length){
      if(!pts.some(p=>p.x===tx&&p.y===ty)) return json(400,{ok:false,error:'FIRST STELE MUST BE ON A START'});
    } else {
    }
    await steles.updateOne({id},{$set:{x:tx,y:ty,updatedAt:Date.now()}});
    return json(200,{ok:true});
  }
  if(req.method==='POST'&&action==='unplace'){
    if(!needAdmin()) return;
    const id=cleanId(body.id);
    await links.deleteMany({$or:[{a:id},{b:id}]});
    await steles.updateOne({id},{$set:{x:null,y:null,updatedAt:Date.now()}});
    return json(200,{ok:true});
  }
  if(req.method==='POST'&&action==='move'){
    if(!needAdmin()) return;
    const id=cleanId(body.id),tx=Number(body.x),ty=Number(body.y);
    if(!okCoord(tx)||!okCoord(ty)) return json(400,{ok:false,error:'BAD COORDS'});
    const doc=await steles.findOne({id});
    if(!doc) return json(404,{ok:false,error:'NOT FOUND'});
    if(doc.x===null||doc.x===undefined) return json(400,{ok:false,error:'NOT PLACED'});
    const others=await steles.find({x:{$ne:null},id:{$ne:id}},{projection:{_id:0}}).toArray();
    if(others.some(p=>p.x===tx&&p.y===ty)) return json(409,{ok:false,error:'TILE OCCUPIED'});
    await steles.updateOne({id},{$set:{x:tx,y:ty,updatedAt:Date.now()}});
    return json(200,{ok:true});
  }

  if(req.method==='PUT'&&action==='starts'){
    if(!needAdmin()) return;
    const pts=(Array.isArray(body.points)?body.points:[]).map(p=>({x:Number(p.x),y:Number(p.y)}))
      .filter(p=>Number.isInteger(p.x)&&Number.isInteger(p.y)&&p.x>=0&&p.y>=0);
    await startsCol.updateOne({key:MAP},{$set:{key:MAP,points:pts,map:MAP}},{upsert:true});
    return json(200,{ok:true,points:pts});
  }
  if(req.method==='POST'&&action==='link'){
    if(!needAdmin()) return;
    const a=cleanId(body.a),b=cleanId(body.b);
    if(!a||!b||a===b) return json(400,{ok:false,error:'BAD PAIR'});
    const [A,B]=await Promise.all([steles.findOne({id:a}),steles.findOne({id:b})]);
    if(!A||!B) return json(404,{ok:false,error:'NOT FOUND'});
    if(A.x===null||B.x===null) return json(400,{ok:false,error:'PLACE BOTH FIRST'});
    const type=String(body.type||'normal')==='gate'?'gate':'normal';
    // 两点之间只保留一个连接：先清掉旧的
    await links.deleteMany({$or:[{a,b},{a:b,b:a}]});
    await links.insertOne({a,b,type,createdAt:Date.now(),map:MAP});
    return json(200,{ok:true,link:{a,b,type}});
  }
  if(req.method==='DELETE'&&action==='link'){
    if(!needAdmin()) return;
    const r=await links.deleteOne({$or:[{a:body.a,b:body.b},{a:body.b,b:body.a}]});
    return json(r.deletedCount?200:404,{ok:!!r.deletedCount});
  }

  // 任意顺序作答
  if(req.method==='POST'&&action==='solve'){
    if(!needUser()) return;
    const id=cleanId(body.id),pid=String(body.problemId||'').trim();
    const doc=await steles.findOne({id});
    if(!doc) return json(404,{ok:false,error:'NOT FOUND'});
    const list=doc.problems||[];
    if(list.indexOf(pid)<0) return json(404,{ok:false,error:'PROBLEM NOT IN THIS STELE'});

    const progDoc=await progressCol.findOne({user:who,steleId:id,map:MAP});
    const cleared=(progDoc&&Array.isArray(progDoc.cleared))?progDoc.cleared.slice():[];
    // 已 AC 的题允许重新提交（upsolve 重做要用），只是不再往 cleared 里重复记。
    const alreadyCleared = cleared.indexOf(pid)>=0;

    const answer=String(body.answer==null?'':body.answer);
    if(!answer.trim()) return json(400,{ok:false,error:'ANSWER REQUIRED',passed:false});
    // ── 每次提交都消耗 Energy（答错也扣）：魔王题 3，普通题 1 ──
    const gateHere=await isGateStele(id);
    const cost=gateHere?COST_GATE:COST_NORMAL;
    const curE=await energyOf(who);
    if(curE<cost) return json(200,{ok:false,passed:false,error:'NO_ENERGY',need:cost,have:curE,energy:curE});
    await itemsCol.updateOne({user:who,item:ENERGY_ITEM},{$inc:{count:-cost},$set:{updatedAt:Date.now()}},{upsert:true});

    // 正常路径：/api/submit（TEXT）或 /api/steps-grade（AI STEPS）先完成正式判题，
    // 并把 userstats.states[pid] 写成 passed；这里核对结果即可，不能拿步骤文字再跑一次
    // 数值/logic 判题（那样 STEPS 的 AC 永远会被判成 JUDGE ERROR）。
    // 只有直接调用 solve（例如前端 /api/submit 网络失败后的兜底）才回退到 judge。
    const stDoc=await stats.findOne({username:who},{projection:{states:1}});
    let passed=!!(stDoc&&stDoc.states&&stDoc.states[pid]==='passed');
    let failError='NOT CORRECT';
    if(!passed){
      const prob=await problems.findOne({id:pid});
      if(!prob) return json(404,{ok:false,error:'PROBLEM NOT FOUND',passed:false});
      const jr=await judge({problem:prob,answer});
      passed=!!jr.correct && !jr.systemError;
      failError=jr.systemError?'JUDGE ERROR':(jr.comment||'NOT CORRECT');
    }
    if(!passed) return json(200,{ok:true,passed:false,energy:(await energyOf(who)),solved:cleared.length,total:list.length,
      error:failError});

    if(!alreadyCleared){
      cleared.push(pid);
      await DAILY_COL.updateOne({user:who,day:today()},{$inc:{solved:1},$setOnInsert:{claimed:{}}},{upsert:true});
    }

    // ── UPSOLVE：这道题当初是通行证代过的，自己重做通过 → 10% 返还一张通行证 ──
    const passCleared = (progDoc && Array.isArray(progDoc.passCleared)) ? progDoc.passCleared.slice() : [];
    const upsolvedArr = (progDoc && Array.isArray(progDoc.upsolved)) ? progDoc.upsolved.slice() : [];
    let refundPass = false;
    const isUpsolve = passCleared.indexOf(pid) >= 0 && upsolvedArr.indexOf(pid) < 0;
    if (isUpsolve) {
      upsolvedArr.push(pid);
      if (Math.random() < 0.10) {
        refundPass = true;
        await itemsCol.updateOne({user:who,item:'devilpass'},{$inc:{count:1},$set:{updatedAt:Date.now()}},{upsert:true});
      }
    }

    await progressCol.updateOne({user:who,steleId:id,map:MAP},
      {$set:{user:who,steleId:id,map:MAP,cleared:cleared,passCleared:passCleared,upsolved:upsolvedArr,updatedAt:Date.now()}},{upsert:true});
    const _e2=await energyOf(who);
    return json(200,{ok:true,passed:true,solved:cleared.length,total:list.length,cleared:cleared,upsolve:isUpsolve,refundPass:refundPass,replay:alreadyCleared,energy:_e2});
  }

  if(req.method==='PUT'&&action==='config'){
    if(!needAdmin()) return;
    const chapter=Number(body.chapter);
    if(!Number.isInteger(chapter)||chapter<1||chapter>40) return json(400,{ok:false,error:'BAD CHAPTER'});

    // steps：每「再」攒多少划痕开下一个箱（增量）；rewards：对应奖励
    const toInts=v=>(Array.isArray(v)?v:String(v==null?'':v).split(/[,\s]+/))
      .map(n=>Math.round(Number(n))).filter(n=>Number.isFinite(n));
    const steps=toInts(body.steps).map(n=>Math.max(1,Math.min(999,n))).slice(0,12);
    const rewards=toInts(body.rewards).map(n=>Math.max(0,Math.min(1000000,n))).slice(0,12);
    if(!steps.length) return json(400,{ok:false,error:'STEPS REQUIRED'});
    if(rewards.length&&rewards.length!==steps.length) return json(400,{ok:false,error:'REWARDS LENGTH MUST MATCH STEPS'});

    const thresholds=[]; let acc=0;
    for(const s of steps){ acc+=s; thresholds.push(acc); }

    await cfg.updateOne({chapter,map:MAP},{$set:{chapter,map:MAP,name:body.name?String(body.name).slice(0,24):undefined,steps,rewards,thresholds,updatedAt:Date.now()}},{upsert:true});
    return json(200,{ok:true,chapter,steps,rewards,thresholds});
  }
  if(req.method==='GET'&&action==='admin-check'){
    if(!needAdmin()) return;
    return json(200,{ok:true,role:user.role});
  }

  if(req.method==='GET'&&action==='config'){
    if(!needUser()) return;
    const all=await cfg.find(mapMatch(MAP),{projection:{_id:0}}).toArray();
    return json(200,{ok:true,config:all});
  }

  // ───────── 道具（items） ─────────
  const ITEM_DEFS={ devilpass:{ price:100000, label:'DEVIL PASS',
    tiers:[{n:1,price:100000},{n:10,price:900000},{n:20,price:1600000},{n:50,price:4500000}] } };
  // ── 魔王通行证定价（服务端唯一权威） ──
  // 约束：rating 1500 + 0 进度 = 100,000；进度满 +50,000；rating 1000→3000 最多 +50,000
  function devilPrice(progress,rating,hour,qty){
    const DEVIL_FLOOR=87500;   // 让 r=1500,p=0 正好落在 100k（内联避免 TDZ）
    const ratingKick=Math.max(0,Math.min(50000,(rating-1000)*25));
    const progressKick=Math.round(Math.max(0,Math.min(1,progress))*50000);
    const base=DEVIL_FLOOR+progressKick+ratingKick;
    const bulk=qty>=50?0.75:qty>=20?0.85:qty>=10?0.95:1;
    const flash=(hour%3===0)?0.85:1;
    return Math.round(base*Math.min(bulk,flash));   // 方案 A：取较优，不叠乘
  }
  async function mapProgress(user){
    const [docs,progs]=await Promise.all([
      steles.find(mapMatch(MAP),{projection:{_id:0,id:1,problems:1}}).toArray(),
      progressCol.find({user,map:MAP},{projection:{_id:0,steleId:1,cleared:1}}).toArray()
    ]);
    const pm=new Map(progs.map(function(x){ return [x.steleId,x.cleared||[]]; }));
    let sum=0,max=0;
    docs.forEach(function(st){
      const total=(st.problems||[]).length; if(!total) return;
      const cl=pm.get(st.id)||[];
      const stars=cl.length>=total?3:(cl.length?Math.min(2,Math.ceil(3*cl.length/total)):0);
      sum+=stars; max+=3;
    });
    return max?sum/max:0;
  }
  function devilRatingOf(){
    return Promise.resolve(0); // 由调用方覆盖，见 shopQuote
  }
  async function shopQuote(user,rating,hour,preProgress){
    const progress=(typeof preProgress==='number')?preProgress:await mapProgress(user);
    const tiers=[1,10,20,50].map(function(n){
      return { n:n, unit:devilPrice(progress,rating,hour,n), total:devilPrice(progress,rating,hour,n)*n };
    });
    const h=Math.floor(hour), mod=((h%3)+3)%3;
    const nextInMs=mod===0?0:(3-mod)*3600000;
    const endsInMs=mod===0?(3600000-(hour-Math.floor(hour))*3600000):0;
    return { progress:progress, anchor:300000, tiers:tiers,
      unit:devilPrice(progress,rating,hour,1),
      flash:{ active:mod===0, nextInMs:nextInMs, endsInMs:mod===0?Math.max(0,Math.round(endsInMs)):0 } };
  }

  function priceOf(def,n){
    if(def&&Array.isArray(def.tiers)){ const t=def.tiers.find(function(x){return x.n===n;}); if(t) return t.price; }
    return (def?def.price:0)*n;
  }
  async function itemCount(user,item){
    const d=await itemsCol.findOne({user,item},{projection:{_id:0,count:1}});
    return (d&&d.count)||0;
  }
  if(req.method==='GET'&&action==='items'){
    if(!needUser()) return;
    const out={};
    for(const k of Object.keys(ITEM_DEFS)) out[k]=await itemCount(who,k);
    return json(200,{ok:true,items:out,defs:ITEM_DEFS});
  }
  if(req.method==='POST'&&action==='buy'){
    if(!needUser()) return;
    const item=String(body.item||'').trim();
    const def=ITEM_DEFS[item];
    if(!def) return json(400,{ok:false,error:'UNKNOWN ITEM'});
    const n=Math.max(1,Math.min(50,Number(body.n)||1));
    let price;
    if(item==='devilpass'){
      const _rr0=await getUserRating(db,who).catch(function(){ return null; });
      const _rt0=(_rr0&&Number(_rr0.rating))||Number(_rr0)||0;
      price=devilPrice(await mapProgress(who),_rt0,new Date().getHours(),n)*n;
    } else {
      price=priceOf(def,n);
    }
    const paid=await spendTokens(db,who,price);
    if(!paid) return json(400,{ok:false,error:'NOT ENOUGH TOKEN',price});
    await itemsCol.updateOne({user:who,item},{$inc:{count:n},$set:{updatedAt:Date.now()},$setOnInsert:{user:who,item}},{upsert:true});
    const count=await itemCount(who,item);
    return json(200,{ok:true,item,count,spent:price,token:totalTokens(paid.token),taken:paid.taken});
  }
  if(req.method==='POST'&&action==='use'){
    if(!needUser()) return;
    const item=String(body.item||'').trim();
    if(!ITEM_DEFS[item]) return json(400,{ok:false,error:'UNKNOWN ITEM'});
    const n=1;   // 魔王通行证一次最多用一张
    const have=await itemCount(who,item);
    if(have<n) return json(400,{ok:false,error:'NOT ENOUGH ITEM',have});

    // 只允许作用于魔王水晶（GATE 源）
    const gateLinks=await links.find(Object.assign({type:'gate'},mapMatch(MAP)),{projection:{_id:0,a:1}}).toArray();
    let gateIds=[...new Set(gateLinks.map(function(l){return l.a;}))];
    // 指定水晶只作"优先目标"：它清满之后，剩下的通行证继续投给其他未满的魔王水晶，
    // 否则 6 张全砸进同一座，只会解锁它下游那一个，玩家会觉得"亏"。
    let preferId=null;
    if(body.steleId){
      preferId=String(body.steleId);
      gateIds=[preferId].concat(gateIds.filter(function(x){ return x!==preferId; }));
    }
    if(!gateIds.length) return json(400,{ok:false,error:'NO DEVIL STELE'});

    // 通行证可能失败：失败率 = 50% − rating/10000（rating 越高越稳）。
    const _rr=await getUserRating(db,who).catch(function(){ return null; });
    const _ratingNum=(_rr && Number(_rr.rating)) || Number(_rr) || 0;
    const failChance=Math.max(0,Math.min(0.5,0.5-_ratingNum/10000));
    const docs=await steles.find(Object.assign({id:{$in:gateIds}},mapMatch(MAP)),{projection:{_id:0,id:1,problems:1}}).toArray();
    const myProg=await progressCol.find({user:who,map:MAP},{projection:{_id:0,steleId:1,cleared:1}}).toArray();
    const doneMap=new Map(myProg.map(function(p){ return [p.steleId,new Set(p.cleared||[])]; }));
    const pending=[];
    docs.forEach(function(st){
      const cleared=doneMap.get(st.id)||new Set();
      (st.problems||[]).forEach(function(pid){ if(!cleared.has(pid)) pending.push({steleId:st.id,pid}); });
    });
    if(!pending.length) return json(400,{ok:false,error:'DEVIL STELES ALREADY FULL'});

    // 按 stele 分组轮流取：n 张通行证尽量落在 n 座不同的水晶上，
    // 否则随机抽会把 6 张全砸进同一座，看起来"只解锁了一个"。
    const buckets=new Map();
    pending.forEach(function(it){
      if(!buckets.has(it.steleId)) buckets.set(it.steleId,[]);
      buckets.get(it.steleId).push(it);
    });
    let order=[...buckets.keys()];
    for(let i=order.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); const t=order[i]; order[i]=order[j]; order[j]=t; }
    if(preferId && order.indexOf(preferId)>=0){ order=[preferId].concat(order.filter(function(x){ return x!==preferId; })); }
    const picked=[];
    let guard=0;
    while(picked.length<n && guard++<200){
      let took=false;
      for(const sid of order){
        if(picked.length>=n) break;
        const b=buckets.get(sid);
        if(b && b.length){ picked.push(b.shift()); took=true; }
      }
      if(!took) break;
    }
    // 逐题写入进度
    // 掷骰：失败就只扣道具、不清题
    if(Math.random()<failChance){
      await itemsCol.updateOne({user:who,item},{$inc:{count:-1}});
      const leftFail=await itemCount(who,item);
      return json(200,{ok:true,failed:true,item,used:1,left:leftFail,chance:failChance,cleared:[],attempt:picked[0]||null});
    }

    const byStele=new Map();
    for(const it of picked){
      if(!byStele.has(it.steleId)) byStele.set(it.steleId,new Set(doneMap.get(it.steleId)||[]));
      byStele.get(it.steleId).add(it.pid);
    }
    for(const [sid,set] of byStele){
      const arr=[...set];
      await progressCol.updateOne({user:who,steleId:sid,map:MAP},
        {$set:{user:who,steleId:sid,map:MAP,cleared:arr,updatedAt:Date.now()},
         $addToSet:{passCleared:{$each:arr.filter(function(x){ return picked.some(function(p){ return p.steleId===sid && p.pid===x; }); })}}},{upsert:true});
    }
    await itemsCol.updateOne({user:who,item},{$inc:{count:-picked.length}});
    const left=await itemCount(who,item);
    return json(200,{ok:true,item,used:picked.length,left,cleared:picked});
  }

  if(req.method==='POST'&&action==='buyEnergy'){
    if(!needUser()) return;
    const times=Math.max(1,Math.min(100,Number(body.n)||1));
    const price=ENERGY_PRICE*times;
    const paid=await spendTokens(db,who,price);
    if(!paid) return json(400,{ok:false,error:'NOT ENOUGH TOKEN',price});
    await itemsCol.updateOne({user:who,item:ENERGY_ITEM},{$inc:{count:ENERGY_PER_BUY*times},$set:{updatedAt:Date.now()}},{upsert:true});
    const e=await energyOf(who);
    return json(200,{ok:true,energy:e,gained:ENERGY_PER_BUY*times,spent:price,token:totalTokens(paid.token)});
  }

  if(req.method==='POST'&&action==='claimQuest'){
    if(!needUser()) return;
    const qid=String(body.id||'');
    const def=QUEST_DEFS.filter(function(q){ return q.id===qid; })[0];
    if(!def) return json(400,{ok:false,error:'UNKNOWN QUEST'});
    const dd=await dailyDoc(who);
    if(dd.claimed&&dd.claimed[qid]) return json(400,{ok:false,error:'ALREADY CLAIMED'});
    if(def.target && (dd.solved||0)<def.target) return json(400,{ok:false,error:'NOT DONE YET',progress:dd.solved||0,target:def.target});
    const setObj={}; setObj['claimed.'+qid]=true;
    // 只有把 claimed[qid] 从非 true 改成 true 的那一个请求才有资格发奖。
    const claimFilter={user:who,day:dd.day};
    claimFilter['claimed.'+qid]={$ne:true};
    if(def.target) claimFilter.solved={$gte:def.target};
    const locked=await DAILY_COL.updateOne(claimFilter,{$set:setObj});
    if(!locked || !locked.matchedCount){
      const cur=await dailyDoc(who);
      if(cur.claimed&&cur.claimed[qid]) return json(400,{ok:false,error:'ALREADY CLAIMED'});
      return json(400,{ok:false,error:'NOT DONE YET',progress:cur.solved||0,target:def.target||0});
    }
    let out={ok:true,id:qid};
    if(def.kind==='energy'){
      await itemsCol.updateOne({user:who,item:ENERGY_ITEM},{$inc:{count:def.amount},$set:{updatedAt:Date.now()}},{upsert:true});
      out.energy=await energyOf(who); out.gained=def.amount;
    } else {
      const add=def.amount;
      await db.collection('users').updateOne({username:who},{$inc:{'token.global':add}});
      const after=await db.collection('users').findOne({username:who},{projection:{token:1}});
      out.token=totalTokens(after&&after.token); out.gained=add;
    }
    return json(200,out);
  }

  if(req.method==='POST'&&action==='claim'){
    if(!needUser()) return;
    const chapter=Number(body.chapter),index=Number(body.index);
    if(!Number.isInteger(chapter)||!Number.isInteger(index)) return json(400,{ok:false,error:'BAD CHEST'});
    const conf=await cfg.findOne(Object.assign({chapter},mapMatch(MAP)));
    // 兼容旧配置：没有 steps 时按等距 3 划痕一箱
    const steps=(conf&&Array.isArray(conf.steps)&&conf.steps.length)?conf.steps:[3,3,3,3,3,3];
    const thresholds=[]; let acc=0;
    for(const s of steps){ acc+=s; thresholds.push(acc); }
    if(index<0||index>=thresholds.length) return json(400,{ok:false,error:'BAD CHEST'});

    const docs=await steles.find(Object.assign({x:{$ne:null}},mapMatch(MAP)),{projection:{_id:0}}).toArray();
    const myProgs=await progressCol.find({user:who,map:MAP},{projection:{_id:0}}).toArray();
    const myMap=new Map(myProgs.map(q=>[q.steleId,q]));
    // 只认星数：每碑 0..3 星，满题才 3 星
    // 与 state 用同一套归一化：老数据没有 cleared 时按前 solved 个补
    const stars=docs.filter(s=>chapterOfX(s.x)===chapter).reduce(function(n,s){
      const list=s.problems||[];
      const p=myMap.get(s.id);
      const cleared=(p&&Array.isArray(p.cleared))?p.cleared:[];
      return n+starsOf(cleared.length,list.length);
    },0);
    if(stars<thresholds[index]) return json(400,{ok:false,error:'NOT ENOUGH STARS',stars:stars,need:thresholds[index],chapter:chapter});

    const key={chapter,index,user:who,map:MAP};
    if(await claims.findOne(key)) return json(409,{ok:false,error:'ALREADY CLAIMED'});

    const base=(conf&&Array.isArray(conf.rewards)&&conf.rewards[index])||0;
    // 十等份权重：1×5、2×3、5、10（共 28），每份再乘 0.70~1.28
    const WEIGHTS=[1,1,1,1,1,2,2,2,5,10];
    const PASS_CHANCE=0.01;                       // 每个 slot 各自 1% 变通行证

    // ① 先判定「魔王通行证」slot（优先级最高）
    const slots=[];
    let passes=0;
    for(let i=0;i<WEIGHTS.length;i++){
      if(Math.random()<PASS_CHANCE){ slots.push({kind:'pass'}); passes++; }
      else {
        const k=0.7+Math.random()*0.58;
        slots.push({kind:'token',value:Math.round(base*WEIGHTS[i]/28*k)});
      }
    }

    // ② 再对剩余 token 内容做暴击判定：概率 = rating/100%，最多 5 连，每次翻倍
    // getUserRating 返回的是对象 { rating, tier, ... }，直接 Number() 会得到 NaN，
    // 一直是 10% 的兜底值。这里显式取 .rating。
    const ratingRaw=await getUserRating(db,who).catch(()=>null);
    const ratingNum=(ratingRaw&&Number(ratingRaw.rating))||(Number(ratingRaw)||1000);
    const critChance=Math.max(0.02,Math.min(0.9,ratingNum/10000));
    let crit=0;
    while(crit<5&&Math.random()<critChance) crit++;
    const mult=Math.pow(2,crit);

    const reward=slots.reduce(function(n,x){ return n+((x.kind==='token'?(x.value||0):0)); },0)*mult;
    if(crit>0) slots.forEach(function(x){ if(x.kind==='token') x.value=(x.value||0)*mult; });

    // 以确定性 _id 插入作为原子占坑：并发请求只有第一个能插入成功，其余 E11000 → 409。
    // 旧的随机 _id 认领记录由上面的 findOne(key) 拦住；不要给它们重复发奖。
    const claimId='chest:'+MAP+':'+who+':'+chapter+':'+index;
    try {
      await claims.insertOne({_id:claimId,...key,at:Date.now(),reward,slots,passes,crit,rating:ratingNum,critChance,map:MAP});
    } catch(e) {
      if(e && (e.code===11000 || e.code===11001)) return json(409,{ok:false,error:'ALREADY CLAIMED'});
      throw e;
    }
    if(reward>0){
      // 原子累加，避免覆盖其他并发/按量扣费写回的 token 字段（totalUsed 等）。
      await db.collection('users').updateOne({username:who},{$inc:{'token.global':reward}});
    }
    if(passes>0){
      await itemsCol.updateOne({user:who,item:'devilpass'},
        {$inc:{count:passes},$set:{updatedAt:Date.now()},$setOnInsert:{user:who,item:'devilpass'}},{upsert:true});
    }
    return json(200,{ok:true,chapter,index,reward,slots,passes,crit,critChance,threshold:thresholds[index],stars:stars});
  }

  return json(404,{ok:false,error:'NO ACTION'});
}

export default wrapHandler(handler,{gate:false});
