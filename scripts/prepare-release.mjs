import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, writeSync } from 'node:fs';

// Writes synchronously, so the line is out before the process exits.
const refuse = (message) => {
  writeSync(2, `${message}\n`);
  process.exit(1);
};

const git = (args) => execFileSync('git', args, { stdio: 'pipe' });

const tagExists = (tag) => {
  try {
    git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]);
    return true;
  } catch {
    return false;
  }
};

// Turns v1.2.3 or 1.2.3 into [1, 2, 3].
const versionParts = (text) => text.replace(/^v/, '').split('.').map(Number);

// Negative when a is lower than b, zero when they are equal, positive when a is higher.
const compareVersions = (a, b) => {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let part = 0; part < 3; part += 1) {
    if (left[part] !== right[part]) {
      return left[part] - right[part];
    }
  }
  return 0;
};

// The highest tag of the form vX.Y.Z, or undefined when there is none.
const latestReleaseTag = () => {
  const tags = git(['tag', '--list', '--no-column'])
    .toString('utf8')
    .split('\n')
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
  return tags.sort(compareVersions).at(-1);
};

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = `v${version}`;

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  refuse(`${version} is not a plain X.Y.Z version`);
}

if (tagExists(tag)) {
  refuse(`tag ${tag} already exists`);
}

const latest = latestReleaseTag();
if (latest !== undefined && compareVersions(version, latest) < 0) {
  refuse(`${version} is lower than the latest release tag ${latest}`);
}

const files = ['packages/collector/package.json', 'orca-plugin.json'];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  writeFileSync(
    file,
    text.replace(/"version": "[^"]*"/, `"version": "${version}"`),
  );
}

execFileSync('git-cliff', ['--tag', tag, '--output', 'CHANGELOG.md'], {
  stdio: 'inherit',
});

const lines = readFileSync('CHANGELOG.md', 'utf8').split('\n');
const start = lines.findIndex((line) => line.startsWith(`## ${version} - `));
const rest = start === -1 ? [] : lines.slice(start + 1);
const next = rest.findIndex((line) => line.startsWith('## '));
const section = next === -1 ? rest : rest.slice(0, next);

if (!section.some((line) => line.startsWith('- '))) {
  refuse(`nothing to release for ${version}: no commits since the last tag`);
}

git(['add', ...files, 'CHANGELOG.md']);
