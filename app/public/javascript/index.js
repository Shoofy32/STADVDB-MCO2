let demo = 'mco2test';

const result = document.querySelector('#result');

document.getElementById('take-node0-offline').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/0/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: true })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('take-node1-offline').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/1/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: true })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('take-node2-offline').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/2/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: true })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('take-node0-online').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/0/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: false })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('take-node1-online').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/1/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: false })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('take-node2-online').addEventListener('click', async () => {
  const response = await fetch('/system/nodes/2/failure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    },
    body: JSON.stringify({ offline: false })
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});
document.getElementById('recoverNow').addEventListener('click', async () => {
  const response = await fetch('/system/recover', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Token': demo
    }
  });

  result.textContent = JSON.stringify(await response.json(), null, 2);
});