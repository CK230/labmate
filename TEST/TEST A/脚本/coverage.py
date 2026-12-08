import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib import font_manager

output = Path('outputs/labmate-eval-20261207')
data = json.loads((output / '测评记录.json').read_text())['data']
font_file = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
font_manager.fontManager.addfont(font_file)
plt.rcParams['font.family'] = font_manager.FontProperties(fname=font_file).get_name()
plt.rcParams.update({'font.size': 12, 'text.color': '#233B50', 'axes.labelcolor': '#233B50', 'xtick.color': '#4C6575', 'ytick.color': '#233B50'})
domains = ['机器学习', '深度学习', '计算机图形学']
formal = [[row for row in data if row['domain'] == domain and row['group'] == 'formal'] for domain in domains]
pilot = [[row for row in data if row['domain'] == domain and row['group'] == 'pilot'] for domain in domains]
color_main, color_secondary = '#233B50', '#6CA1B7'

fig, (left, right) = plt.subplots(1, 2, figsize=(10.3, 3.8))
fig.subplots_adjust(left=.145, right=.965, top=.65, bottom=.20, wspace=.48)
fig.text(.067, .92, 'LabMate 测评样本与得分点', size=20, weight='bold')
fig.text(.067, .83, '18 份手册均已在 LabMate 本地导入，其中 15 份用于正式评估。', size=11, color='#4C6575')

for axis, title, unit in [(left, '样本分组', '手册数（份）'), (right, '正式样本评分清单', '得分点（项）')]:
    axis.set_title(title, loc='left', pad=25, fontsize=14, color='#233B50')
    axis.set_xlabel(unit, labelpad=6, fontsize=10)
    axis.set_yticks(range(len(domains)), domains)
    axis.invert_yaxis()
    axis.tick_params(axis='both', length=0)
    for spine in axis.spines.values():
        spine.set_visible(False)
    axis.grid(axis='x', color='#E6EFF3', linewidth=.8)
    axis.set_axisbelow(True)

def stack(axis, first, second, first_label, second_label):
    axis.barh(range(3), first, color=color_main, height=.5, label=first_label)
    axis.barh(range(3), second, left=first, color=color_secondary, height=.5, label=second_label)
    for y, (a, b) in enumerate(zip(first, second)):
        axis.text(a / 2, y, str(a), ha='center', va='center', color='white', fontsize=10)
        axis.text(a + b / 2, y, str(b), ha='center', va='center', color='#162A3A', fontsize=10)
    axis.legend(loc='lower left', bbox_to_anchor=(0, .98), frameon=False, ncol=2, fontsize=9, borderaxespad=0)

stack(left, list(map(len, formal)), list(map(len,pilot)), '正式', '试评')
left.set_xticks(range(8))
critical = [sum(item['critical'] for row in group for item in row['items']) for group in formal]
other = [sum(len(row['items']) for row in group) - key for group, key in zip(formal, critical)]
stack(right, critical, other, '关键项', '其他项')
right.set_xlim(0, 55)
right.set_xticks([0, 10, 20, 30, 40, 50])
fig.savefig(output / '测评样本覆盖.png', dpi=200, facecolor='white')
