import fs from 'node:fs/promises';
const root='/private/tmp/labmate-eval-1207';
const rubrics=JSON.parse(await fs.readFile(`${root}/rubrics.json`,'utf8'));
const scores=JSON.parse(await fs.readFile(`${root}/scores.json`,'utf8'));
// References were selected during document review. Version-two references follow
// retained step IDs so insertions do not shift citations to an unrelated step.
const references={
 ML03:[[1,2,4,5,6,7,8],[1],[1],[2],[4],[5],[6],[7],[8],[9]],
 ML04:[[2,5,8,10],[1,2],[3],[4,5],[5],[6,7],[8],[9,10],[10,11]],
 ML10:[[1,4,5],[2],[3],[1,4],[5],[6],[6],[7]],
 ML12:[[2,3,4,7,8],[1],[2,3,4],[5,6],[7,8],[9,10,11],[12,13,14],[15]],
 DL02:[[4,5,6,7,8],[1],[1],[2,3],[4],[5,6],[7],[8]],
 DL03:[[3,4,5,6,8,9,10,11],[1],[2,3],[4,5,6],[7],[7],[8],[9],[9,10],[11,12],[13]],
 DL04:[[4,6,10,11,12],[1],[1],[2,3],[4,5,6],[7,8,9],[10,11,12],[12]],
 CG03:[[3,4,5,6,7,8],[1,2],[3,4,5],[5,6,7],[2,7,8],[7,8],[9]],
 CG04:[[3,4,5,6,7],[1,2],[3,4],[3,5],[6,9],[7,8],[10]],
 CG05:[[4,5,6],[1,2,3],[4],[5],[5,8],[7],[6,10],[10]],
 CG06:[[2,3,4,5],[1,2],[3],[4],[5],[6,7],[9]],
 CG07:[[4,5,6,7,8,9],[1,2,3],[4,8],[5,6,7],[9],[10,11,12],[15]],
 CG08:[[2,4,5,6,7],[1,2,3],[4,7],[5],[6],[9],[8,10,11],[12]],
};
for(const [id,refs] of Object.entries(references)){
 const row=rubrics.find(x=>x.id===id);
 const run=JSON.parse(await fs.readFile(`${root}/runs/${id}.json`,'utf8'));
 if(refs.length!==row.items.length)throw new Error(id);
 scores[id]={};
 for(const version of ['v1','v2']){
  const plan=run[version].plan;
  scores[id][version]={items:{},blockers:[]};
  row.items.forEach((item,i)=>{
   const steps=refs[i].map(n=>run.v1.plan.steps[n-1]);
   const indices=steps.map(s=>plan.steps.findIndex(t=>t.id===s.id)+1).filter(Boolean);
   const labels=indices.map(n=>`${n}「${plan.steps[n-1].title}」`).join('、');
   scores[id][version].items[item.id]=[2,`步骤 ${labels}，结合前置条件及最终验收，覆盖本项要求。`];
  });
 }
}
scores.ML12.v1.items['ML12-07']=[1,'步骤 14 要求根据梯度范数记录画图，但步骤 10–11 没有安排梯度范数的读取时刻和记录操作，需补充。'];
scores.ML12.v2.items['ML12-07']=[2,'新增步骤 10 规定 backward 后、step 前读取梯度及按轮聚合，步骤 11–12 记录，步骤 15 绘制三类比较图。'];
for(const row of rubrics){
 for(const v of ['v1','v2']){
  if(Object.keys(scores[row.id]?.[v]?.items??{}).length!==row.items.length)throw new Error(`Missing ${row.id} ${v}`);
 }
}
await fs.writeFile(`${root}/scores.json`,JSON.stringify(scores,null,2)+'\n');
