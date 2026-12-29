const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ROOT = __dirname;

function rosterPath() {
  const candidates = [
    path.join(ROOT, '矽递科技人员名单.md'),
    path.join(ROOT, 'employees.md'),
    path.join(process.env.HOME || '', 'Downloads', '矽递科技人员名单 (1).md')
  ];
  return candidates.find(file => fs.existsSync(file)) || candidates[1];
}
function stableEmployeeId(department, name) {
  return `P-${crypto.createHash('sha1').update(`${department}|${name}`).digest('hex').slice(0, 10)}`;
}
const divisionGroups = {
  'CSG': ['CSG', 'IoT方案', 'SenseCraft', '网站方案'],
  'GMO': ['GMO', '总经办'],
  'SCM': ['SCM', 'AMC', '品质', '物流', '计划', '采购'],
  'STU': ['工程', '测试开发', '硬件TE', '认证TE', '软件TE', '电子开发', 'EE', 'layout', '结构开发', 'ID', 'ME', '包装', '软件开发', '项目管理'],
  'PMD': ['AI Robotics', 'AI Sensing', 'Maker', 'Sensor Network', 'Service（BPM）', '应用开发'],
  'IT && HR': ['信息化', '人力资源'],
  'COM': ['品牌设计', '方案', '社区'],
  'FIN': ['核算', '财务管理'],
  'SMG': ['区域销售（中国）', '区域销售（亚太）', '区域销售（欧洲）', '区域销售（美洲）', '原型服务', '日本分公司', '用户增长', '电商', '美国分公司', '销售支持'],
  '证券事务部': ['证券事务部']
};
const divisionByDepartment = Object.entries(divisionGroups).reduce((map, [division, departments]) => { departments.forEach(department => { map[department] = division; }); return map; }, {});
function readEmployees(source = fs.readFileSync(rosterPath(), 'utf8')) {
  const lines = source.split(/\r?\n/);
  const employees = [];
  let department = '';
  for (const line of lines) {
    if (/^##\s+/.test(line) && !/^###\s+/.test(line)) { department = ''; continue; }
    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (heading) {
      department = heading[1].replace(/\s*(?:\(\s*\d+\s*人\s*\)|（\s*\d+\s*人\s*）)\s*$/, '').trim();
      continue;
    }
    if (!department) continue;
    const bullet = line.match(/^\s*-\s+(.+?)\s*$/);
    if (!bullet) continue;
    const name = bullet[1].replace(/（兼属[^）]*）/g, '').trim();
    if (!name || name.includes('|')) continue;
    employees.push({ id: stableEmployeeId(department, name), name, department, division: divisionByDepartment[department] || department });
  }
  // Keep compatibility with the original simple `id | name | department` roster format.
  if (!employees.length) {
    return lines.map(line => {
      const match = line.match(/^\s*-\s*([^|]+)\|\s*([^|]+)\|\s*(.+?)\s*$/);
      return match && { id: match[1].trim(), name: match[2].trim(), department: match[3].trim(), division: match[3].trim() };
    }).filter(Boolean);
  }
  return employees;
}

module.exports = { readEmployees, rosterPath };
