import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyBboxPatch, Rectangle
from matplotlib.backends.backend_pdf import PdfPages

out = Path('outputs/labmate-eval-20261207')
raw = json.loads((out / '最终统计.json').read_text())
summary = raw['summary']
rows = [r for r in raw['results'] if r['分组'] == 'formal']
assert len(rows) == 15
font_manager.fontManager.addfont('/System/Library/Fonts/Supplemental/Arial Unicode.ttf')
plt.rcParams.update({'font.family': font_manager.FontProperties(fname='/System/Library/Fonts/Supplemental/Arial Unicode.ttf').get_name(), 'pdf.fonttype': 42})
NAVY='#20334A'
TEAL='#087F83'
MUTED='#62758A'
BG='#F4F7FA'
LINE='#DFE7ED'
AMBER='#B67A2A'

def text(fig, x, y, s, size=12, color=NAVY, weight='normal', **kwargs):
    return fig.text(x,y,s,fontsize=size,color=color,weight=weight,**kwargs)

def box(fig,x,y,w,h,face='white'):
    fig.add_artist(FancyBboxPatch((x,y),w,h,boxstyle='round,pad=0.009,rounding_size=0.012',facecolor=face,edgecolor='none',transform=fig.transFigure,zorder=0))

def footer(fig):
    text(fig,.045,.035,'15 份正式样本  /  一次方案修订  /  Codex 单评审文档审核',10,MUTED)
    text(fig,.955,.035,'LabMate  ·  2026.12.07',10,MUTED,ha='right')

fig=plt.figure(figsize=(15,10),facecolor=BG)
text(fig,.045,.938,'方案修订后的得分与可执行性',27,weight='bold')
text(fig,.045,.898,'15 份正式实验的配对结果，首次方案与一次修订后的方案使用相同评分清单。',12,MUTED)

cards=[(.045,'平均流程得分',f'{summary["修订平均分"]:.2f}',f'首次 {summary["首次平均分"]:.2f} 分',f'+{summary["平均提升"]:.2f} 分'),
       (.36,'预计可执行',f'{summary["修订通过"]}/15',f'首次 {summary["首次通过"]}/15',f'{summary["修订通过"]/15:.1%}'),
       (.675,'得分提高的实验',f'{summary["得分提高"]}/15',f'{summary["得分持平"]} 个持平，{summary["得分下降"]} 个下降','20.0%')]
for x,label,value,before,change in cards:
    box(fig,x,.70,.28,.145)
    text(fig,x+.018,.813,label,13,MUTED)
    text(fig,x+.018,.750,value,34,TEAL,weight='bold')
    text(fig,x+.018,.718,before,11,MUTED)
    text(fig,x+.26,.718,change,12,TEAL,weight='bold',ha='right')

box(fig,.045,.345,.42,.30)
text(fig,.065,.606,'预计可执行的方案由 12 份增至 14 份',17,weight='bold')
text(fig,.065,.568,'每个方块代表 1 份实验，关键项全部满分时判为通过。',11,MUTED)
for y,label,n in [(.493,'首次方案',12),(.418,'修订方案',14)]:
    text(fig,.065,y+.008,label,12)
    for i in range(15):
        fig.add_artist(Rectangle((.135+i*.0176,y),.0135,.031,transform=fig.transFigure,facecolor=TEAL if i<n else '#E5BD80',edgecolor='none'))
    text(fig,.445,y+.007,f'{n}/15',12,weight='bold',ha='right')
text(fig,.065,.365,'通过率  80.0% → 93.3%     提高 13.3 个百分点',12,TEAL,weight='bold')

box(fig,.50,.345,.455,.30)
text(fig,.52,.606,'3 份实验得分提高',17,weight='bold')
text(fig,.52,.568,'首次得分',10,MUTED)
text(fig,.795,.568,'修订后得分',10,MUTED)
changed=sorted([r for r in rows if r['变化']>0],key=lambda r:r['变化'],reverse=True)
names={'ML06':'SVD 与数值稳定性','ML12':'初始化与残差网络','ML11':'自动求导与 XOR'}
for i,r in enumerate(changed):
    y=.516-i*.068
    text(fig,.52,y,f'{r["编号"]}  {names[r["编号"]]}',12)
    text(fig,.757,y,f'{r["v1"]:.2f} → {r["v2"]:.2f}',13,weight='bold',ha='center')
    text(fig,.933,y,f'+{r["变化"]:.2f}',13,TEAL,weight='bold',ha='right')

box(fig,.045,.105,.91,.19)
text(fig,.065,.258,'修订带来改善，仍有 1 份方案存在关键问题',17,weight='bold')
text(fig,.065,.219,'ML06 修正 SVD 变换顺序，ML12 补全梯度范数记录，两份方案达到预计可执行标准。',12)
text(fig,.065,.182,'ML11 得分提高至 94.44 分，仍需补充前序梯度清零，才能正确观察梯度累积。',12)
text(fig,.065,.135,'评分依据手册与方案文本。12 份初版已满分，修订增加细节时，得分可能仍然持平。',11,MUTED)
footer(fig)
fig.savefig(out/'评测结果总览.png',dpi=220,facecolor=BG)

detail=plt.figure(figsize=(15,12),facecolor='white')
text(detail,.045,.949,'全部正式实验的修改前后得分',25,weight='bold')
text(detail,.045,.914,'流程评分满分 100 分  /  按首次得分由低到高排列  /  分数保留两位小数',12,MUTED)
ordered=sorted(rows,key=lambda r:(r['v1'],r['编号']))
headers=[(.055,'实验'),(.64,'首次方案'),(.74,'修订方案'),(.825,'提升'),(.925,'修订后判定')]
detail.add_artist(Rectangle((.045,.851),.91,.039,transform=detail.transFigure,facecolor=NAVY))
for x,label in headers:text(detail,x,.864,label,11,'white',ha='left' if x==.055 else 'center')
for i,r in enumerate(ordered):
    y=.827-i*.045
    if i%2==0:detail.add_artist(Rectangle((.045,y-.018),.91,.045,transform=detail.transFigure,facecolor='#F4F7FA',zorder=0))
    text(detail,.055,y,r['编号'],11,MUTED)
    text(detail,.12,y,r['实验'],12)
    text(detail,.64,y,f'{r["v1"]:.2f}',13,ha='center')
    text(detail,.74,y,f'{r["v2"]:.2f}',13,TEAL,weight='bold',ha='center')
    text(detail,.825,y,f'+{r["变化"]:.2f}' if r['变化']>0 else '0.00',12,TEAL if r['变化']>0 else MUTED,ha='center')
    text(detail,.925,y,'通过' if r['v2通过'] else '未通过',12,TEAL if r['v2通过'] else AMBER,ha='center')
text(detail,.055,.111,'平均得分',13,weight='bold')
text(detail,.64,.111,f'{summary["首次平均分"]:.2f}',15,weight='bold',ha='center')
text(detail,.74,.111,f'{summary["修订平均分"]:.2f}',15,TEAL,weight='bold',ha='center')
text(detail,.825,.111,f'+{summary["平均提升"]:.2f}',14,TEAL,weight='bold',ha='center')
text(detail,.925,.111,'14/15 通过',12,TEAL,weight='bold',ha='center')
text(detail,.055,.074,'通过判定要求关键项全部得 2 分且无额外阻断性错误。高总分的方案仍可能因关键项缺失而未通过。',10,MUTED)
footer(detail)
detail.savefig(out/'全部实验得分对比.png',dpi=220,facecolor='white')
with PdfPages(out/'评测图表.pdf') as pdf:
    pdf.savefig(fig,facecolor=BG)
    pdf.savefig(detail,facecolor='white')
print('Exported 2 PNG charts and a 2-page PDF.')
