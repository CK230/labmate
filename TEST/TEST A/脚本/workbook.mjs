import fs from 'node:fs/promises';
import path from 'node:path';
import { Workbook, SpreadsheetFile } from '@oai/artifact-tool';

const temporary = '/private/tmp/labmate-eval-1207';
const out = path.resolve('outputs/labmate-eval-20261207');
const read = async (file, fallback) => {
  try { return JSON.parse(await fs.readFile(`${temporary}/${file}`, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
};
const rubrics = await read('rubrics.json');
const manuals = new Map((await read('manuals.json')).map(x => [x.name,x]));
const scores = await read('scores.json', {});
const historical = await read('historical-cg02.json', null);
const data = await Promise.all(['formal', 'pilot'].flatMap(group => rubrics.filter(row => row.group === group)).map(async row => ({
  ...row, run: await read(`runs/${row.id}.json`, {}), scores: scores[row.id] ?? {},
})));
const formal = data.filter(row => row.group === 'formal');
const success = call => call?.status >= 200 && call.status < 300;
const book = Workbook.create();
const overview = book.worksheets.add('总览');
const experiments = book.worksheets.add('逐实验');
const items = book.worksheets.add('逐项评分');
const sources = book.worksheets.add('材料与口径');
const example = historical?.extracted_content_matches ? book.worksheets.add('历史评分示例') : null;
const font = 'Helvetica Neue';
const ink = '#233B50';
const mid = '#336B87';
const mute = '#56717C';
const headerFill = '#F2F2F2';
const sectionFill = '#E6EFF3';

function set(sheet, cell, value) { sheet.getRange(cell).values = [[value]]; }
function formula(sheet, cell, value) { sheet.getRange(cell).formulas = [[value]]; }
function init(sheet, title, last, rows, widths) {
  sheet.showGridLines = false;
  sheet.getRange('A:A').format.columnWidth = 2.83203125;
  const body = sheet.getRange(`B2:${last}${rows}`);
  body.format.font = {name:font, size:10, color:ink};
  body.format.verticalAlignment = 'center';
  body.format.rowHeight = 14;
  sheet.getRange(`B2:${last}2`).format.borders = {bottom:{style:'thin', color:'#B6CBD6'}};
  sheet.getRange('B2').format.font = {name:font, size:14, bold:true, color:ink};
  sheet.getRange('B2').format.rowHeight = 23;
  sheet.getRange('B3').format.font = {name:font, size:10, color:mute};
  set(sheet,'B2',title);
  set(sheet,'B3',sheet.name);
  for (const [col,width] of Object.entries(widths)) sheet.getRange(`${col}:${col}`).format.columnWidthPx = width;
}
function header(sheet, cellRange) {
  const range = sheet.getRange(cellRange);
  range.format.fill = headerFill;
  range.format.horizontalAlignment = 'center';
  range.format.font = {name:font,size:10,bold:true,color:ink};
  range.format.rowHeight = 14;
}
function section(sheet, row, from, to, label) {
  set(sheet,`A${row}`,'x');
  set(sheet,`${from}${row}`,label);
  sheet.getRange(`A${row}`).format.font = {name:font,size:10,color:'#AAC0C8'};
  const band = sheet.getRange(`${from}${row}:${to}${row}`);
  band.format.fill = sectionFill;
  band.format.font = {name:font,size:10,bold:true,color:ink};
  band.format.rowHeight = 20;
}
function wrap(sheet, cell) { sheet.getRange(cell).format.wrapText = true; }
function num(sheet, cell, format='#,##0') {
  const range = sheet.getRange(cell);
  range.setNumberFormat(format);
  range.format.horizontalAlignment = 'right';
}
const recordEnd = 6 + data.length;
const formalEnd = 6 + formal.length;
const itemCount = data.reduce((n,row)=>n + row.items.length,0);

init(items,'评分清单与方案证据','K',6+itemCount,{B:86,C:76,D:102,E:58,F:190,G:435,H:63,I:400,J:63,K:400});
section(items,5,'B','K','评分项与判分依据');
items.getRange('B6:K6').values = [['检查项','实验编号','维度','关键项','手册位置','满分条件','v1 得分','v1 证据与理由','v2 得分','v2 证据与理由']];
header(items,'B6:K6');
items.freezePanes.freezeRows(6);
const ranges = new Map();
const itemRows = [];
for (const row of data) {
  const start = itemRows.length+7;
  for (const item of row.items) {
    const one = row.scores.v1?.items?.[item.id];
    const two = row.scores.v2?.items?.[item.id];
    for (const [grade,version] of [[one,row.run.v1],[two,row.run.v2]]) {
      if (grade && (!version || ![0,1,2].includes(grade[0]) || !grade[1])) throw new Error(`Invalid score evidence ${item.id}`);
    }
    itemRows.push([item.id,row.id,item.dimension,Number(item.critical),item.source,item.standard,one?.[0]??null,one?.[1]??null,two?.[0]??null,two?.[1]??null]);
  }
  ranges.set(row.id,[start,itemRows.length+6]);
}
items.getRange(`B7:K${itemCount+6}`).values = itemRows;
wrap(items,`F7:G${itemCount+6}`);
wrap(items,`I7:I${itemCount+6}`);
wrap(items,`K7:K${itemCount+6}`);
for (const col of ['H','J']) {
  items.getRange(`${col}7:${col}${itemCount+6}`).format.fill = '#FFF8E8';
  items.dataValidations.add({range:`${col}7:${col}${itemCount+6}`,rule:{type:'whole',operator:'between',formula1:0,formula2:2}});
  num(items,`${col}7:${col}${itemCount+6}`);
}
itemRows.forEach((row,index) => {
  const width = Math.max(Array.from(row[5]).length, Array.from(row[7]??'').length, Array.from(row[9]??'').length);
  items.getRange(`B${7+index}:K${7+index}`).format.rowHeight = width>82 ? 44 : width>42 || Array.from(row[4]).length>16 ? 30 : 14;
});

init(experiments,'首次方案和一次修订的配对比较','W',recordEnd,{B:77,C:65,D:240,E:102,F:88,G:101,H:101,I:105,J:88,K:350,L:75,M:75,N:82,O:85,P:85,Q:132,R:84,S:88,T:88,U:88,V:360,W:90});
section(experiments,5,'B','W','逐实验评分与运行状态');
experiments.getRange('B6:W6').values = [['实验编号','分组','实验','课程类别','本地导入','v1 状态','v2 状态','反馈类型','目标检查项','学生式反馈原句','v1 得分','v2 得分','差值（分）','v1 可执行','v2 可执行','可执行性变化','目标修复','退步关键项数','v1 额外错误','v2 额外错误','异常与关键错误证据','已请求修订']];
header(experiments,'B6:W6');
experiments.freezePanes.freezeRows(6);
for (const [index,row] of data.entries()) {
  const r=index+7;
  const state=row.run;
  const before=(state.initialCalls??[]).at(-1);
  const after=(state.revisionCalls??[]).at(-1);
  const initialStatus=state.v1 ? '已生成' : before ? '生成失败' : '待运行';
  const revisedStatus=state.v2 ? '已应用' : after?.status===422 ? '需要澄清' : after ? (success(after)?'应用失败':'生成失败') : '待运行';
  const notes=[before?.response?.error,after?.response?.error,state.application?.response?.error];
  for (const version of ['v1','v2']) for (const problem of row.scores[version]?.blockers??[]) notes.push(`${version} ${problem.note}`);
  experiments.getRange(`B${r}:K${r}`).values=[[row.id,row.group==='formal'?'正式':'试评',row.title,row.domain,success(state.upload)?'成功':state.upload?'失败':'待导入',initialStatus,revisedStatus,state.feedback?.type??null,state.feedback?.target??null,state.feedback?.text??null]];
  experiments.getRange(`T${r}:W${r}`).values=[[row.scores.v1 ? (row.scores.v1.blockers??[]).length : null,row.scores.v2 ? (row.scores.v2.blockers??[]).length : null,notes.filter(Boolean).join('\n')||null,after?'是':'否']];
  const [a,b]=ranges.get(row.id);
  const one=`'逐项评分'!H${a}:H${b}`;
  const two=`'逐项评分'!J${a}:J${b}`;
  const key=`'逐项评分'!E${a}:E${b}`;
  const targetIndex=row.items.findIndex(item=>item.id===state.feedback?.target);
  formula(experiments,`L${r}`,`=IF(COUNT(${one})<>${row.items.length},"",100*SUM(${one})/${2*row.items.length})`);
  formula(experiments,`M${r}`,`=IF(COUNT(${two})<>${row.items.length},"",100*SUM(${two})/${2*row.items.length})`);
  formula(experiments,`N${r}`,`=IF(COUNT(L${r}:M${r})<2,"",M${r}-L${r})`);
  formula(experiments,`O${r}`,`=IF(OR(L${r}="",T${r}=""),"",IF(AND(COUNTIFS(${key},1,${one},2)=SUM(${key}),T${r}=0),"通过","未通过"))`);
  formula(experiments,`P${r}`,`=IF(OR(M${r}="",U${r}=""),"",IF(AND(COUNTIFS(${key},1,${two},2)=SUM(${key}),U${r}=0),"通过","未通过"))`);
  formula(experiments,`Q${r}`,`=IF(OR(O${r}="",P${r}=""),"",O${r}&"→"&P${r})`);
  if (targetIndex>=0 && state.feedback?.type==='卡点反馈') {
    formula(experiments,`R${r}`,`=IF(OR(N${r}="",'逐项评分'!H${a+targetIndex}=2),"",IF('逐项评分'!J${a+targetIndex}=2,"已修复","未完全修复"))`);
  }
  formula(experiments,`S${r}`,`=IF(N${r}="","",COUNTIFS(${key},1,${one},2,${two},"<2"))`);
}
num(experiments,`L7:N${recordEnd}`,'0.0');
num(experiments,`S7:U${recordEnd}`);
for (const c of ['D','K','V']) wrap(experiments,`${c}7:${c}${recordEnd}`);
experiments.getRange(`B7:W${recordEnd}`).format.rowHeight=data.some(r=>r.run.feedback)?34:14;
for (const range of [`O7:P${recordEnd}`,`R7:R${recordEnd}`]) experiments.getRange(range).conditionalFormats.add('containsText',{text:'未',format:{fill:'#FBE8E3',font:{color:'#972D28'}}});

init(sources,'来源材料、运行记录与评分口径','M',recordEnd+13,{B:78,C:68,D:490,E:442,F:92,G:86,H:95,I:95,J:170,K:170,L:225,M:265});
section(sources,5,'B','M','手册与运行记录');
sources.getRange('B6:M6').values=[['实验编号','分组','实验手册文件','输入实验环境','提取区段','索引片段','v1 耗时（秒）','修订耗时（秒）','v1 请求时间 UTC','修订请求时间 UTC','试运行库实验 ID','手册 SHA-256']];
header(sources,'B6:M6');
sources.freezePanes.freezeRows(6);
sources.getRange(`B7:M${recordEnd}`).values=data.map(row=>{
  const state=row.run;
  const v1=state.initialCalls?.at(-1);
  const v2=state.revisionCalls?.at(-1);
  return [row.id,row.group==='formal'?'正式':'试评',row.file,row.environment,manuals.get(row.file)?.sections.length??null,state.upload?.response?.chunks??null,v1?v1.ms/1000:null,v2?v2.ms/1000:null,v1?.time??null,v2?.time??null,state.experimentId??null,state.sha256??null];
});
for (const c of ['D','E','L','M']) wrap(sources,`${c}7:${c}${recordEnd}`);
sources.getRange(`B7:M${recordEnd}`).format.rowHeight=38;
num(sources,`H7:I${recordEnd}`,'0.0');
section(sources,recordEnd+2,'B','M','复核口径');
const methodology=[
  ['总体','15 个正式样本与 3 个试评样本。材料是课程手册。分析单位是一份手册在一个固定环境下的方案。'],
  ['运行设置','LabMate 57e7653，配置模型 deepseek-flash，课程知识库未勾选。使用独立测评 SQLite；系统内部按原有方式提取与检索。'],
  ['评审方式','由 Codex 对照参考清单逐项做文档审阅。单评审，保留证据位置及缺失说明。预计可执行是静态评审结论。'],
  ['评分规则','2＝正确具体且可落实，1＝正确但需补充，0＝遗漏或错误。关键项全部得 2 且额外阻断性错误为 0，判为预计可执行。'],
  ['缺失值','空白评分表示该版本尚未评分或产出。总览的横线或 n.a. 表示没有可用评分或有效分母。'],
  ['反馈规则','一次请求，描述学生看到的现象与一个卡点。基线无卡点时选关键验收项请系统讲清。只分析首份成功应用的修订。'],
  ['配对口径','仅对两个版本均完成评分的正式实验计算变化。目标卡点指标还要求反馈目标的 v1 得分低于 2。'],
  ['样本关联','DL03 与 DL04 共用 Transformer 分类环节；两份手册作为不同任务组合计入。汇总采用描述性统计。'],
];
sources.getRange(`B${recordEnd+3}:C${recordEnd+10}`).values=methodology;
for(let r=recordEnd+3;r<=recordEnd+10;r++) {
  const original=sources.getRange(`C${r}`).values[0][0];
  set(sources,`C${r}`,null);
  set(sources,`D${r}`,original);
  wrap(sources,`D${r}`);
  sources.getRange(`B${r}:M${r}`).format.rowHeight=29;
}

let historicalExample = null;
if(example){
  const caseRow=rubrics.find(row=>row.id==='CG02');
  const evidence=[
    '目标与步骤 4–5 分别写明中点法和 Bresenham 的基本实现任务。',
    '前置条件、步骤 1–2 明确复用 freeglut 控制台项目及 800×600 正交坐标。',
    '步骤 3 通过 putPixel 调用 GL_POINTS；步骤 4 和验收明确禁止替代画线。',
    '步骤 4 给出 d₀、E/NE 分支、增量更新和 x 到达 x₁ 的边界校验。',
    '步骤 5 给出整数误差初始化、分支、增量和到达 x₁ 的终止条件。',
    '步骤 6 要求同窗区分两算法；步骤 7 给出 3 组不同斜率、含水平线的端点。',
    '步骤 8 明确提交可编译工程或 main.cpp、必要注释和能区分算法的截图。',
  ];
  historicalExample={id:caseRow.id,file:caseRow.file,source:'既有 LabMate 本机数据库',environment:historical.environment,created_at:historical.created_at,matchedExtractedChunks:141,plan:historical.plan,ratings:caseRow.items.map((item,i)=>({item:item.id,score:2,evidence:evidence[i]})),additionalBlockers:0,score:100,predictedExecutable:true};
  init(example,'历史初版的逐项评分示例','F',18,{B:99,C:175,D:405,E:62,F:454});
  set(example,'D3','CG02 历史方案，2026-12-06 06:50（北京时间）。历史版本仅用于示例。');
  example.getRange('D3').format.font={name:font,size:10,italic:true,color:mute};
  section(example,5,'B','F','中点法与 Bresenham 画直线');
  example.getRange('B6:F6').values=[['检查项','出处','满分条件','得分','方案证据']];
  header(example,'B6:F6');
  example.getRange('B7:F13').values=caseRow.items.map((item,i)=>[item.id,item.source,item.standard,2,evidence[i]]);
  wrap(example,'C7:D13');
  wrap(example,'F7:F13');
  example.getRange('B7:F13').format.rowHeight=30;
  section(example,15,'B','F','历史方案结论');
  set(example,'B16','流程得分');
  formula(example,'E16','=100*SUM(E7:E13)/14');
  set(example,'F16','预计可执行。历史手册 141 个文本片段与当前材料一致。');
  set(example,'B17','修订状态');
  set(example,'F17','历史记录仅保存 v1。');
}

init(overview,'LabMate 方案测评总览','M',39,{B:240,C:88,D:88,E:90,F:68,G:83,H:83,I:83,J:83,K:83,L:78,M:78});
section(overview,5,'B','E','正式评估指标');
overview.getRange('B6:E6').values=[['指标','分子 / 数值','分母','比例']];
header(overview,'B6:E6');
const range = col => `'逐实验'!${col}7:${col}${formalEnd}`;
const count = (col,value)=>`COUNTIF(${range(col)},"${value}")`;
const countScores = col=>`COUNT(${range(col)})`;
const average = col=>`AVERAGE(${range(col)})`;
const metric=[
  ['正式样本数',`=COUNTA(${range('B')})`],
  ['LabMate 本地导入成功',`=${count('F','成功')}`,'=C7'],
  ['首次方案生成成功',`=IF(D9=0,"—",${count('G','已生成')})`,`=${count('G','已生成')}+${count('G','生成失败')}`],
  ['首次方案已评分',`=${countScores('L')}`,`=${count('G','已生成')}`],
  ['首次方案平均分',`=IF(C10=0,"—",${average('L')})`],
  ['已评分方案预计可执行',`=IF(C10=0,"—",${count('O','通过')})`,'=C10'],
  ['提交修订请求',`=${count('W','是')}`],
  ['已应用修订',`=${count('H','已应用')}`,'=C13'],
  ['需要澄清',`=${count('H','需要澄清')}`,'=C13'],
  ['修订生成失败',`=${count('H','生成失败')}`,'=C13'],
  ['修订应用失败',`=${count('H','应用失败')}`,'=C13'],
  ['完成评分的有效配对',`=${countScores('N')}`,'=C13'],
  ['配对平均变化（分）',`=IF(C18=0,"—",${average('N')})`],
  ['配对中位变化（分）',`=IF(C18=0,"—",MEDIAN(${range('N')}))`],
  ['得分上升',`=IF(C18=0,"—",${count('N','>0.0000001')})`,'=C18'],
  ['得分持平',`=IF(C18=0,"—",C18-C21-C23)`,'=C18'],
  ['得分下降',`=IF(C18=0,"—",${count('N','<-0.0000001')})`,'=C18'],
  ['未通过→通过',`=IF(C18=0,"—",${count('Q','未通过→通过')})`,'=C18'],
  ['通过→未通过',`=IF(C18=0,"—",${count('Q','通过→未通过')})`,'=C18'],
  ['持续通过',`=IF(C18=0,"—",${count('Q','通过→通过')})`,'=C18'],
  ['持续未通过',`=IF(C18=0,"—",${count('Q','未通过→未通过')})`,'=C18'],
  ['目标卡点修复',`=IF(D28=0,"—",${count('R','已修复')})`,`=${count('R','已修复')}+${count('R','未完全修复')}`],
  ['存在关键项退步的案例',`=IF(C18=0,"—",${count('S','>0')})`,'=C18'],
  ['无卡点细化后仍通过',`=IF(D30=0,"—",COUNTIFS(${range('I')},"无卡点细化",${range('Q')},"通过→通过"))`,`=COUNTIFS(${range('I')},"无卡点细化",${range('Q')},"通过→通过")+COUNTIFS(${range('I')},"无卡点细化",${range('Q')},"通过→未通过")`],
];
for(const [index,[label,value,denominator]] of metric.entries()){
  const row=7+index;
  set(overview,`B${row}`,label);
  formula(overview,`C${row}`,value);
  if(denominator){
    formula(overview,`D${row}`,denominator);
    formula(overview,`E${row}`,`=IFERROR(C${row}/D${row},"n.a.")`);
  }
}
num(overview,'C7:D30');
for(const row of [11,19,20]) num(overview,`C${row}`,'0.0');
num(overview,'E7:E30','0.0%');
overview.getRange('B7:E30').format.rowHeight=14;

const chartWasScored=formal.some(row=>row.scores.v1 && row.scores.v2);
const chart=overview.charts.add('bar',{});
if(chartWasScored){
  chart.title='正式实验首次方案与修订得分';
  for(const [label,col,color] of [['首次方案','L',ink],['修订方案','M',mid]]){
    const series=chart.series.add(label);
    series.categoryFormula=`'逐实验'!$B$7:$B$${formalEnd}`;
    series.formula=`'逐实验'!$${col}$7:$${col}$${formalEnd}`;
    series.fill=color;
  }
  chart.legend={position:'top',textStyle:{typeface:font}};
  chart.yAxis={min:0,max:100,numberFormatCode:'0',numberFormatSourceLinked:false};
}else{
  section(overview,25,'G','J','样本与评分清单覆盖');
  overview.getRange('G25:J25').format.rowHeight=14;
  overview.getRange('G26:J26').values=[['课程类别','正式样本','试评样本','正式得分点']];
  header(overview,'G26:J26');
  const domains=['机器学习','深度学习','计算机图形学'];
  for(const [i,domain] of domains.entries()){
    const r=27+i;
    set(overview,`G${r}`,domain);
    formula(overview,`H${r}`,`=${count('E',domain)}`);
    formula(overview,`I${r}`,`=COUNTIF('逐实验'!E${formalEnd+1}:E${recordEnd},G${r})`);
    set(overview,`J${r}`,formal.filter(row=>row.domain===domain).reduce((n,row)=>n+row.items.length,0));
  }
  chart.setData(overview.getRange('G26:I29'));
  chart.title='实验样本覆盖（份）';
  chart.series.items[0].fill=ink;
  chart.series.items[1].fill=mid;
  chart.legend={position:'top',textStyle:{typeface:font}};
  chart.yAxis={min:0,numberFormatCode:'0',numberFormatSourceLinked:false};
}
chart.titleTextStyle.typeface=font;
chart.titleTextStyle.fontSize=13;
chart.xAxis={axisType:'textAxis',majorGridlines:null,minorGridlines:null,textStyle:{typeface:font,fontSize:10}};
chart.setPosition('G5','M23');
const note = chartWasScored
  ? '预计可执行依据方案文本和手册逐项判断。评审方式为 Codex 单评审。'
  : '新方案生成和修订等待数据出站授权。历史方案见历史评分示例。';
set(overview,'B33',note);
overview.getRange('B33').format.font={name:font,size:10,italic:true,color:mute};

if (!formal[0].scores.v1 && !formal[0].scores.v2) {
  const [a,b]=ranges.get(formal[0].id);
  const before=items.getRange(`H${a}:H${b}`);
  const after=items.getRange(`J${a}:J${b}`);
  const perfect=Array.from({length:b-a+1},()=>[2]);
  before.values=perfect;
  after.values=perfect;
  set(experiments,'T7',0);
  set(experiments,'U7',0);
  set(items,`H${a}`,0);
  book.recalculate();
  const [score1,score2,delta,pass1,pass2,transition]=experiments.getRange('L7:Q7').values[0];
  if(score1!==90 || score2!==100 || delta!==10 || pass1!=='未通过' || pass2!=='通过' || transition!=='未通过→通过') {
    throw new Error(`Incorrect calculation on temporary test inputs: ${JSON.stringify([score1,score2,delta,pass1,pass2,transition])}`);
  }
  before.clear({applyTo:'contents'});
  after.clear({applyTo:'contents'});
  experiments.getRange('T7:U7').clear({applyTo:'contents'});
}
book.recalculate();
for(const [sheet,area] of [[overview,'A1:M34'],[experiments,'A1:N10'],[items,'A1:K10'],[sources,'A1:I10'],...(example?[[example,'A1:F18']]:[])]){
  try {
    const preview=await book.render({sheetName:sheet.name,range:area,scale:1,format:'png'});
    await fs.writeFile(`${temporary}/${sheet.name}.png`,new Uint8Array(await preview.arrayBuffer()));
  } catch(error) { console.log('Preview issue',sheet.name,error.message); }
}
const checked=await book.inspect({kind:'table',range:'总览!B7:E30',include:'values,formulas',tableMaxRows:24,tableMaxCols:4});
console.log(checked.ndjson);
const errors=await book.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:100}});
console.log(errors.ndjson);
await fs.mkdir(out,{recursive:true});
await (await SpreadsheetFile.exportXlsx(book)).save(`${out}/LabMate-方案测评.xlsx`);
const record=data.map(({items,run,scores,...meta})=>({...meta,items,run,scores}));
await fs.writeFile(`${out}/测评记录.json`,JSON.stringify({revision:'57e7653',evaluation:'document_review_single_reviewer',historicalExample,data:record},null,2)+'\n');
