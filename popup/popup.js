const av = document.getElementById('av');
const nameEl = document.getElementById('name');
const subEl = document.getElementById('sub');

window.flimbusPopup.onShow((info) => {
  nameEl.textContent = info.name || 'Flimbus';
  subEl.textContent = info.video ? 'Incoming video call' : 'Incoming call';
  av.replaceChildren();
  if (info.avatar) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = info.avatar;
    av.append(img);
  } else {
    av.textContent = (info.name || 'F').trim().slice(0, 1).toUpperCase() || 'F';
  }
});

document.getElementById('yes').addEventListener('click', () => window.flimbusPopup.act('answer'));
document.getElementById('no').addEventListener('click', () => window.flimbusPopup.act('decline'));
