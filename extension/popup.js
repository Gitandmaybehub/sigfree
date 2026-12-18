// The toolbar popup: shows whether SigFree answers, how many signatures it has, and which sites are on.
const statusLine = document.getElementById('status')

function show({ sigfree, sigfreeStatus }) {
  const count = Object.keys(sigfree?.signatures || {}).length || (sigfree?.html ? 1 : 0)
  const reachable = Boolean(sigfreeStatus?.ok)
  if (reachable || count) {
    // Saved signatures still work while SigFree is closed, so say Offline instead of Connected then.
    statusLine.textContent = `${reachable ? 'Connected' : 'Offline'}, ${count} ${count === 1 ? 'profile' : 'profiles'}`
    statusLine.className = reachable ? 'status ok' : 'status off'
  } else {
    statusLine.textContent = 'Open SigFree on this Mac'
    statusLine.className = 'status off'
  }
  for (const el of document.querySelectorAll('.switch')) {
    // An old SigFree has no site choices: every site is on.
    el.setAttribute('aria-checked', String(sigfree?.sites?.[el.dataset.site] !== false && Boolean(sigfree)))
  }
}

const read = () => chrome.storage.local.get(['sigfree', 'sigfreeStatus']).then(show)
read()
// Ask for fresh data right away, then redraw with it.
chrome.runtime.sendMessage({ type: 'sigfree:refresh', force: true }).then(read, read)

document.getElementById('open').addEventListener('click', () => {
  window.open('http://127.0.0.1:8793/#install', '_blank')
  window.close()
})
