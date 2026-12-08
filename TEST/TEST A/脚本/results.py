import csv
import json
from pathlib import Path
from statistics import mean, median

base=Path('outputs/labmate-eval-20261207')
data=json.loads((base/'测评记录.json').read_text())['data']
rows=[]
for case in data:
    row={'编号':case['id'],'分组':case['group'],'实验':case['title']}
    for version in ['v1','v2']:
        scores=case['scores'][version]
        assert len(scores['items'])==len(case['items'])
        assert all(x[0] in [0,1,2] and x[1] for x in scores['items'].values())
        row[version]=100*sum(x[0] for x in scores['items'].values())/(2*len(case['items']))
        row[version+'通过']=all(scores['items'][item['id']][0]==2 for item in case['items'] if item['critical']) and len(scores['blockers'])==0
    row['变化']=row['v2']-row['v1']
    rows.append(row)
formal=[r for r in rows if r['分组']=='formal']
summary={'正式样本':len(formal),'试评样本':len(rows)-len(formal),'首次平均分':mean(r['v1'] for r in formal),'修订平均分':mean(r['v2'] for r in formal),'平均提升':mean(r['变化'] for r in formal),'中位提升':median(r['变化'] for r in formal),'首次通过':sum(r['v1通过'] for r in formal),'修订通过':sum(r['v2通过'] for r in formal),'得分提高':sum(r['变化']>1e-8 for r in formal),'得分持平':sum(abs(r['变化'])<1e-8 for r in formal),'得分下降':sum(r['变化']<-1e-8 for r in formal)}
targets=[c for c in data if c['group']=='formal' and c['run']['feedback']['type']=='卡点反馈' and c['scores']['v1']['items'][c['run']['feedback']['target']][0]<2]
summary['目标卡点数']=len(targets)
summary['完全修复目标卡点']=sum(c['scores']['v2']['items'][c['run']['feedback']['target']][0]==2 for c in targets)
(base/'最终统计.json').write_text(json.dumps({'summary':summary,'results':rows},ensure_ascii=False,indent=2))
with (base/'逐实验得分.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
print(json.dumps(summary,ensure_ascii=False))

import matplotlib.pyplot as plt
from matplotlib import font_manager
font_manager.fontManager.addfont('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
plt.rcParams['font.family']=font_manager.FontProperties(fname='/System/Library/Fonts/Supplemental/Arial Unicode.ttf').get_name()
fig,axes=plt.subplots(1,2,figsize=(12,6.5),gridspec_kw={'width_ratios':[2,1]})
fig.subplots_adjust(left=.08,right=.96,top=.83,bottom=.16,wspace=.35)
fig.suptitle('LabMate 正式样本方案评分（15 份）',fontsize=19,y=.96)
for i,r in enumerate(formal):
    axes[0].plot([r['v1'],r['v2']],[i,i],color='#90A8B5',lw=2)
axes[0].scatter([r['v1'] for r in formal],range(15),s=42,color='#233B50',label='首次方案',zorder=3)
axes[0].scatter([r['v2'] for r in formal],range(15),s=42,color='#4797AD',marker='s',label='修订方案',zorder=4)
axes[0].set_yticks(range(15),[r['编号'] for r in formal])
axes[0].invert_yaxis()
axes[0].set_xlim(0,105)
axes[0].set_xlabel('流程评分（0–100 分）')
axes[0].legend(frameon=False,ncol=2,loc='lower left')
bars=axes[1].bar(['首次方案','修订方案'],[summary['首次通过']/15*100,summary['修订通过']/15*100],color=['#233B50','#4797AD'],width=.5)
axes[1].set_ylim(0,110)
axes[1].set_title('预计可执行比例',pad=15)
axes[1].set_ylabel('比例（%）')
for bar,n in zip(bars,[summary['首次通过'],summary['修订通过']]):
    axes[1].text(bar.get_x()+bar.get_width()/2,bar.get_height()+3,f'{n}/15\n{n/15:.1%}',ha='center',fontsize=11)
for ax in axes:
    for spine in ['top','right']: ax.spines[spine].set_visible(False)
    ax.grid(axis='x' if ax==axes[0] else 'y',color='#E9EEF1')
    ax.set_axisbelow(True)
fig.text(.08,.045,'Codex 单评审文档审核，0/1/2 分量表。预计可执行依据关键项与方案错误判断。',fontsize=10,color='#56717C')
fig.savefig(base/'正式评测结果.png',dpi=200,facecolor='white')
