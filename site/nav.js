const menu = document.querySelector('.menu-toggle');
const sections = document.querySelector('#sections');
function toggle(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.querySelector('path').setAttribute('d', open ? 'M5 5l14 14M5 19L19 5' : 'M3 7h18M3 17h18');
  sections.classList.toggle('is-open', open);
}
menu.addEventListener('click', () => {
  const open=menu.getAttribute('aria-expanded')!=='true';
  toggle(open);
  if(open) sections.querySelector('a').focus({preventScroll:true});
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && sections.classList.contains('is-open')) {
    toggle(false);
    menu.focus();
  }
});
for(const type of ['pointerdown','focusin']) document.addEventListener(type,event=>{
  if(!event.target.closest('header.nav')) toggle(false);
});
const lang=document.querySelector('.lang');
lang.addEventListener('click',()=>{
  const link=new URL(lang.href);
  link.search=location.search;
  link.hash=location.hash;
  lang.href=link.href;
});
