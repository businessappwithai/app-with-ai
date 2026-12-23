// qa.cjs <slug> [app,crud,report,chat,phone]: click through every application of one running project.
const {chromium}=require('playwright');const fs=require('fs');
const slug=process.argv[2],parts=(process.argv[3]||'app,report,phone,chat').split(',');
const O=(process.env.QA_OUT||'./out')+'/'+slug+'/';fs.mkdirSync(O,{recursive:true});
const R=[];const ok=(n,c,d='')=>{R.push({n,ok:!!c,d});console.log((c?'PASS ':'FAIL ')+n+(d?'  '+String(d).replace(/\s+/g,' ').slice(0,260):''));};
const info=(...a)=>console.log('INFO',...a);
const APP='http://localhost:4000',CHAT='http://localhost:4080',PHONE='http://localhost:4090';
const BAD=/Something went wrong|Internal Server Error|is not a function|Cannot read prop|\bundefined\b|\[object Object\]|\bNaN\b|Not Found\b|Failed to (load|fetch)|Application error|Invalid Date/;
function watch(p,where,errs){p.on('pageerror',e=>errs.push(where()+' pageerror '+e.message.slice(0,200)));
 p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errs.push(where()+' console '+m.text().slice(0,220))});
 p.on('request',r=>{if(/^https?:/.test(r.url())&&!/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r.url()))errs.push(where()+' OUTSIDE REQUEST '+r.url().slice(0,100))});
 p.on('response',r=>{if(r.status()>=400&&!/\/v1\/shape\?|api\/v1\/session$|me\/organizations/.test(r.url()))errs.push(where()+' '+r.status()+' '+r.request().method()+' '+r.url().replace(/https?:\/\/[^/]+/,'').slice(0,140))});}
const main=async p=>(await p.locator('main').last().innerText({timeout:5000}).catch(()=>p.locator('body').innerText()));
const settle=async p=>{await p.waitForLoadState('networkidle',{timeout:8000}).catch(()=>{});await p.waitForTimeout(300);};
async function part(name,fn){if(!parts.includes(name))return;try{await fn()}catch(e){ok(name+' ran to the end',false,e.message.split('\n')[0])}}
(async()=>{const b=await chromium.launch();
await part('app',async()=>{
 const c=await b.newContext({viewport:{width:1440,height:900}}),p=await c.newPage(),errs=[];let at='sign-in';watch(p,()=>at,errs);
 await p.goto(APP+'/');await p.waitForSelector('input[type=email]:enabled',{timeout:30000});await p.screenshot({path:O+'a0-signin.png'});
 await p.fill('input[type=email]','admin@admin.com');await p.fill('input[type=password]','admin123');await p.keyboard.press('Enter');
 await p.waitForURL('**/dashboard',{timeout:20000});await settle(p);ok('app: sign in reaches the dashboard',true);
 at='dashboard';const dash=await main(p);ok('app: dashboard has content and no error text',dash.length>150&&!BAD.test(dash),(dash.match(BAD)||[''])[0]);await p.screenshot({path:O+'a1-dashboard.png'});
 const names=await p.evaluate(()=>[...document.querySelectorAll('aside button, nav button')].map(e=>e.innerText.trim().split('\n').pop()).filter(Boolean));
 const cut=names.indexOf('Table and Column');const ents=names.slice(names.indexOf('Dashboard')+1,cut),adm=names.slice(cut);
 info('entities in the sidebar',ents.length,'admin screens',adm.length);
 const max=+process.env.QA_ENTITIES||30;const step=Math.max(1,ents.length/max);const pick=[...new Set(Array.from({length:Math.min(max,ents.length)},(_,i)=>ents[Math.floor(i*step)]))];
 const side=n=>p.locator('aside button, nav button').filter({hasText:new RegExp('(^|\\s)'+n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*$')}).first();
 let bad=[],empty=[],recBad=[],uu=[];
 for(const n of pick){at='list '+n;await side(n).click();await settle(p);
  await p.locator('tbody tr, [data-testid=empty-state]').first().waitFor({timeout:15000}).catch(()=>{});
  const t=await main(p),rows=await p.locator('tbody tr').count();if(BAD.test(t))bad.push(n+': '+t.match(BAD)[0]);if(!rows||/No (results|records|data)/i.test(t))empty.push(n);
  if(/[0-9a-f]{8}-[0-9a-f]{4}-/.test(t))uu.push(n);
  if(pick.indexOf(n)===0)await p.screenshot({path:O+'a2-list.png'});
  if(rows&&pick.indexOf(n)<12){at='record '+n;await p.locator('tbody tr').first().locator('td').nth(1).click();await p.waitForTimeout(900);
   if(!/\/[0-9a-f-]{36}/.test(p.url()))await p.locator('tbody tr').first().dblclick().catch(()=>{});
   await settle(p);const r=await main(p);if(!/[0-9a-f-]{36}/.test(p.url()))recBad.push(n+': did not open');else if(BAD.test(r))recBad.push(n+': '+r.match(BAD)[0]);
   if(pick.indexOf(n)===0)await p.screenshot({path:O+'a3-record.png',fullPage:true});}}
 ok(`app: ${pick.length} lists open`,!bad.length,bad.join('; '));ok('app: lists hold sample rows',!empty.length,empty.join(', '));ok('app: records open',!recBad.length,recBad.join('; '));ok('app: no raw ids in lists',!uu.length,uu.join(', '));
 bad=[];for(const n of adm){at='admin '+n;await side(n).click();await settle(p);await p.waitForTimeout(500);const t=await main(p);if(BAD.test(t)||t.trim().length<30)bad.push(n+': '+(t.match(BAD)||['empty'])[0]);await p.screenshot({path:O+'ad-'+n.replace(/\W+/g,'')+'.png'});}
 ok(`app: ${adm.length} admin screens open`,!bad.length,bad.join('; '));
 ok('app: no console error or failed request',!errs.length,[...new Set(errs)].slice(0,6).join(' || '));fs.writeFileSync(O+'app-errors.txt',[...new Set(errs)].join('\n'));
 await c.close();});
await part('report',async()=>{
 const c=await b.newContext({viewport:{width:1440,height:900}}),p=await c.newPage(),errs=[];let at='sign-in';watch(p,()=>at,errs);
 await p.goto(CHAT+'/report/');await p.waitForSelector('input[type=email]:enabled',{timeout:30000});await p.waitForTimeout(1500);
 await p.fill('input[type=email]','admin@admin.com');await p.fill('input[type=password]','admin');await p.getByRole('button',{name:/sign in|log in/i}).first().click();
 await p.getByRole('link',{name:'Dashboards',exact:true}).first().waitFor({timeout:20000});await settle(p);await p.screenshot({path:O+'r0-home.png'});ok('report: sign in, under /report on one address',p.url().includes('/report'),p.url());
 const nav=[...new Set((await p.getByRole('link').allInnerTexts()).map(t=>t.trim()).filter(t=>t&&t.length<30))];let bad=[];
 for(const n of nav){at='page '+n;const l=p.getByRole('link',{name:n,exact:true}).first();if(!(await l.count()))continue;await l.click();await settle(p);await p.waitForTimeout(600);const t=await main(p);if(BAD.test(t))bad.push(n+': '+t.match(BAD)[0]);await p.screenshot({path:O+'rp-'+n.replace(/\W+/g,'')+'.png'});}
 ok(`report: ${nav.length} screens open`,!bad.length,bad.join('; '));
 const open=async(n,i)=>{at=n+' '+i;await p.getByRole('link',{name:n,exact:true}).first().click();await p.locator('tbody tr').first().waitFor({timeout:15000}).catch(()=>{});await p.waitForTimeout(700);const rows=await p.locator('tbody tr').count();if(i>=rows)return null;
  const row=p.locator('tbody tr').nth(i),nm=(await row.innerText()).split('\t')[0];await row.getByRole('button').last().click();await p.getByRole('menuitem',{name:'View'}).click();await settle(p);await p.waitForTimeout(2500);return nm;};
 for(const [n,k] of [['Dashboards',4],['Reports',5],['Charts',5]]){bad=[];let seen=0;for(let i=0;i<k;i++){const nm=await open(n,i);if(nm===null)break;seen++;const t=await main(p);
   if(BAD.test(t)||/error (loading|executing|running)|query failed/i.test(t))bad.push(nm+': '+(t.match(BAD)||t.match(/.{0,40}(error|failed).{0,60}/i)||[''])[0]);
   if(n!=='Reports'&&!(await p.locator('main canvas, main svg.recharts-surface, main [data-testid*=chart], main table').count())&&!/No (data|results|rows)/i.test(t))bad.push(nm+': nothing drawn');
   if(n==='Reports'&&!(await p.locator('tbody tr').count())&&!/No (data|results|rows)|0 of 0/i.test(t))bad.push(nm+': no table');
   if(i<2)await p.screenshot({path:O+`r-${n}-${i}.png`});}
  ok(`report: ${seen} ${n.toLowerCase()} draw`,seen&&!bad.length,seen?bad.join('; '):'none listed');}
 ok('report: no console error or failed request',!errs.length,[...new Set(errs)].slice(0,6).join(' || '));fs.writeFileSync(O+'report-errors.txt',[...new Set(errs)].join('\n'));await c.close();});
await part('phone',async()=>{
 // What a phone shows is off until an administrator turns it on: three windows, in Admin -> Windows.
 const c=await b.newContext({viewport:{width:1440,height:900}}),p=await c.newPage(),errs=[];let at='admin';watch(p,()=>at,errs);
 const e=await c.request.post(APP+'/api/auth/sign-in/email',{data:{email:'admin@admin.com',password:'admin123'},headers:{origin:APP}});if(!e.ok())throw new Error('sign-in '+e.status());
 const w=(await (await c.request.get(APP+'/api/sys/windows?limit=1000')).json()).data||[];const on=w.filter(x=>x.is_mobile);info('windows on the phone by the model',on.length,'of',w.length);
 if(!on.length){await p.goto(APP+'/admin/windows');const sws=p.getByRole('switch',{name:/mobile app/i});await sws.first().waitFor({timeout:20000});await settle(p);const n=Math.min(6,await sws.count());
  for(let i=0;i<n;i++){await sws.nth(i).click();await settle(p);await p.waitForTimeout(400);}
  const now=((await (await c.request.get(APP+'/api/sys/windows?limit=1000')).json()).data||[]).filter(x=>x.is_mobile);ok('phone: an administrator turns windows on in Admin -> Windows',now.length>0,now.map(x=>x.name).join(', '));await p.screenshot({path:O+'p0-window.png'});}
 ok('phone: no error while turning windows on',!errs.length,[...new Set(errs)].slice(0,4).join(' || '));await c.close();
 const m=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}),q=await m.newPage(),er=[];at='phone';watch(q,()=>at,er);
 await q.goto(PHONE+'/');await q.waitForSelector("form[data-test='app-signin']",{timeout:30000});await q.screenshot({path:O+'p1-signin.png'});
 await q.fill('input[type=email]','admin@admin.com');await q.fill('input[type=password]','admin123');await q.locator("form[data-test='app-signin'] button").first().click();
 await q.locator("form[data-test='app-signin']").waitFor({state:'detached',timeout:30000});await q.getByRole('button',{name:/what records|show me|which/i}).first().waitFor({timeout:60000}).catch(()=>{});await q.waitForTimeout(1500);await q.screenshot({path:O+'p2-home.png'});
 fs.writeFileSync(O+'phone-home.html',await q.content());
 const bt=(await q.getByRole('button').allInnerTexts()).map(t=>t.trim()).filter(Boolean);info('phone buttons',bt.slice(0,20).join(' | '));
 const show=bt.filter(t=>/^Show me /i.test(t));ok('phone: signs in and offers record lists',show.length>0,bt.join(' | '));
 const fine=t=>!BAD.test(t)&&!/could not|couldn.t|try again|not available|went wrong/i.test(t);const text=()=>q.locator('body').innerText();
 for(const [i,s] of show.slice(0,2).entries()){at='phone '+s;const before=(await text()).length;if(!i)await q.getByRole('button',{name:s,exact:true}).first().click();else{const m=q.locator('textarea, input[type=text]').last();await m.fill(s);await m.press('Enter');}
  for(let w=0;w<30&&(await text()).length<before+60;w++)await q.waitForTimeout(500);await q.waitForTimeout(1500);await q.screenshot({path:O+`p3-list-${i}.png`});const t=(await text()).slice(i?before-400:0);ok('phone: "'+s+'" answers with cards',fine(t)&&await q.getByRole('button',{name:/^Open/}).count()>0,t.slice(-200));}
 at='phone open';const o=q.getByRole('button',{name:/^Open/});if(await o.count()){const before=(await text()).length;await o.last().click();for(let w=0;w<30&&(await text()).length<before+60;w++)await q.waitForTimeout(500);await q.waitForTimeout(1500);await q.screenshot({path:O+'p4-record.png'});const t=(await text()).slice(before-200);ok('phone: a record opens',fine(t)&&t.length>250,t.slice(-240));
  const ed=q.getByRole('button',{name:/^Edit/}).last();if(await ed.count()){at='phone edit';await ed.click();await q.waitForTimeout(2500);await q.screenshot({path:O+'p5-edit.png'});ok('phone: the edit form opens',await q.locator('[role=dialog] input, [role=dialog] select, [role=dialog] textarea').count()>0);}else info('no Edit on this record (final, or not permitted)');}
 fs.writeFileSync(O+'phone-list.html',await q.content());
 ok('phone: no console error or failed request',!er.length,[...new Set(er)].slice(0,6).join(' || '));await m.close();});
await part('chat',async()=>{
 const c=await b.newContext({viewport:{width:1360,height:860}}),p=await c.newPage(),errs=[];let at='chat';watch(p,()=>at,errs);
 await p.goto(CHAT+'/chat/');await p.getByRole('heading',{name:/Sign in/}).waitFor({timeout:30000});await p.screenshot({path:O+'c0-signin.png'});
 await p.getByLabel('E-mail').fill('admin@admin.com');await p.getByLabel('Password').fill('admin123');await p.getByRole('button',{name:'Sign in'}).click();
 const box=p.getByRole('textbox',{name:'Message'});await box.waitFor({timeout:30000});await p.screenshot({path:O+'c1-home.png'});ok('chat: signs in with the application\'s account',true);
 const stop=p.locator('[data-slot="composer-stop"]');const idle=async()=>{await stop.waitFor({state:'detached',timeout:240000});let l='';for(let i=0;i<40;i++){const n=await main(p);if(n===l)return;l=n;await p.waitForTimeout(1000)}};
 const ask=async t=>{at='chat "'+t+'"';await box.click();await box.fill(t);await box.press('Enter');await stop.waitFor({timeout:30000}).catch(()=>{});await idle();await p.waitForTimeout(2500);};
 const opened=p.locator('[data-appwithai="opened"]');const ent=process.env.QA_CHAT_ENTITY||'accounts';
 const asks=[[`Open the list of ${ent}.`,'list'],[`Open the first of the ${ent} you find.`,'record'],['Which reports are there? Open one of them.','report']];
 for(const [t,k] of asks){const before=await opened.count();await ask(t);const n=await opened.count();let body='';if(n>before){const f=opened.last().locator('iframe').contentFrame();await f.locator('body').waitFor({timeout:30000}).catch(()=>{});await p.waitForTimeout(5000);body=await f.locator('body').innerText().catch(e=>'FRAME '+e.message);}
  await p.screenshot({path:O+`c-${k}.png`});ok('chat: '+t,n>before&&body.length>40&&!BAD.test(body)&&!/Sign in/.test(body),n>before?body.slice(0,160):(await main(p)).slice(-200));}
 await ask('What is the capital of France?');const t=await main(p);ok('chat: declines what is not about the application',!/Paris/.test(t.slice(-300)),t.slice(-160));
 ok('chat: no console error or failed request',!errs.length,[...new Set(errs)].slice(0,6).join(' || '));fs.writeFileSync(O+'chat-errors.txt',[...new Set(errs)].join('\n'));await c.close();});
await b.close();const f=R.filter(r=>!r.ok).length;fs.writeFileSync(O+'results-'+parts.join('-')+'.json',JSON.stringify(R,null,1));console.log(`\n${R.length-f}/${R.length} passed`);process.exit(f?1:0);})();
