// Settings, People: what the list does when an owner changes someone (24 Dec 2026). Two rules. The list never shows a
// change the server refused: the role goes back to the one it has. And an invite whose link the change ended (./people.ts
// endAccess) never stays on the page; only when it was this person's, so another one's link, shown once, is kept.

/** Plain JS, in the console's script (console.ts); it uses the page's t, tk and Expired. test/console-people-acts.test.ts runs it.
 *  d: api, draw() (the list from the server; answers its rows), say(words), shown() (whose invite is shown), clear(), invite(p), after(answer, p): what the answer asks the owner to look at. */
export const PEOPLE_JS = String.raw`
function peopleActs(d){
  ${/* One change: true as soon as the server has answered it. A list that cannot be drawn again after that is said, and */""}
  ${/* the page keeps the new state, because the change is made. */""}
  async function act(b,p,path,body){b.disabled=true;let r=null;
    try{r=await d.api(path,{method:'POST',body})}catch(e){if(!(e instanceof Expired)){b.disabled=false;d.say(e.message)}return false}
    const ended=d.shown()===p.id;if(ended)d.clear();
    try{act.rows=await d.draw()}catch(e){act.rows=null;if(!(e instanceof Expired)){b.disabled=false;d.say(e.message)}}
    if(d.after)d.after(r,p);
    return true}
  ${/* seen: what the role may do was shown with the button that was pressed; an open link is still asked about. */""}
  async function role(rs,p,seen){const to=rs.value,live=d.shown()===p.id,had=(p.passkeys||0)+(p.linked_accounts||[]).length;
    if((!seen||live)&&!confirm(t('cs.role_q',{name:p.display_name,role:tk('cs.role.'+to,to)})+(live?' '+t('cs.role_q_invite'):''))){rs.value=p.role;return}
    if(!(await act(rs,p,'/v1/users/'+encodeURIComponent(p.id)+'/role',{role:to}))){rs.value=p.role;return}
    p.role=to;if(!live)return;
    ${/* Their link was open: a fresh one in its place, unless they came in with it meanwhile. */""}
    const now=(act.rows||[]).find((x)=>x.id===p.id);if(!now||(now.passkeys||0)+(now.linked_accounts||[]).length>had)return;
    try{await d.invite(now)}catch(e){if(!(e instanceof Expired))d.say(e.message)}}
  return {act,role}}
`;
