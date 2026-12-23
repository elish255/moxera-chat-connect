import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Session } from "@supabase/supabase-js";
import { getAdminSession, subscribeAuth } from "@/lib/auth";
import { requireSupabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { sendMoxeraAdminSms, sendMoxeraWithdrawalPaidSms } from "@/lib/darsms-admin";
import { CustomerSupportInbox } from "@/components/customer-support-chat";
import { AdminPlanPriceSetting } from "@/components/admin-plan-price-setting";
import { AdminPaymentProviderSetting } from "@/components/admin-payment-provider-setting";

export const Route = createFileRoute("/admin")({ component: Admin });
type User = { id:string; full_name:string; username:string; email:string; phone:string; country:string; status:string; payment_status:string; balance:number; created_at:string; paid_at?:string|null; membership_level?:string; invited_count?:number; activation_push_count?:number; activation_blocked_at?:string|null };
type Withdrawal = { id:string; user_id:string; amount:number; fee:number; net_amount:number; status:string; created_at:string; method:string; account:string; admin_remark?:string|null; moxera_users?:{username?:string;phone?:string} };
type AdminNotification = { id:string; user_id:string|null; title:string; message:string; is_broadcast:boolean; read_at:string|null; created_at:string };
const dateText=(v?:string|null)=>v?new Date(v).toLocaleString():"—";
function Admin(){
 const [deletingUsers,setDeletingUsers]=useState(false);
 const nav=useNavigate(); const [session,setSession]=useState<Session|null>(null); const [profiles,setUsers]=useState<User[]>([]); const [authBannedIds,setAuthBannedIds]=useState<Set<string>>(new Set()); const users=useMemo(()=>profiles.map(u=>authBannedIds.has(u.id)&&u.status!=="banned"?{...u,status:"banned"}:u),[profiles,authBannedIds]); const [selectedUserIds,setSelectedUserIds]=useState<Set<string>>(new Set()); const [withdrawals,setWithdrawals]=useState<Withdrawal[]>([]); const [adminNotifications,setAdminNotifications]=useState<AdminNotification[]>([]); const [totalUnreadNotifications,setTotalUnreadNotifications]=useState(0); const [showReadNotifications,setShowReadNotifications]=useState(false); const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [busy,setBusy]=useState(false); const [title,setTitle]=useState("Moxera"); const [message,setMessage]=useState(""); const [search,setSearch]=useState(""); const [tab,setTab]=useState("Users"); const [smsGroup,setSmsGroup]=useState("Not Active"); const [smsMessage,setSmsMessage]=useState("Habari [username], wezesha akaunti yako ya MOXERA AGENCIES leo kwa mtaji wa 15,000 tu. Gusa link kuingia https://www.moxeras.site/login"); const [smsBusy,setSmsBusy]=useState(false);
 const db=(()=>{try{return requireSupabase()}catch{return null}})();
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState(false);
  const loadRevision = useRef(0);
  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setSessionError("");
    try {
      if (!db) throw new Error("Supabase haijawekwa.");
      const { error } = await db.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (error) throw error;
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : "Admin login imeshindikana.",
      );
    } finally {
      setBusy(false);
    }
  }
  const load = useCallback(async () => {
    if (!db) return;
    const revision = ++loadRevision.current;
    setLoadingData(true);
    setDataError(false);
    try {
      const [
        bans,
        userResult,
        withdrawalResult,
        notificationResult,
        unreadResult,
      ] = await Promise.all([
        db
          .rpc("moxera_admin_auth_banned_ids")
          .abortSignal(AbortSignal.timeout(8_000)),
        db
          .from("moxera_users")
          .select("*")
          .order("created_at", { ascending: false })
          .abortSignal(AbortSignal.timeout(8_000)),
        db
          .from("moxera_withdrawals")
          .select("*,moxera_users(username,phone)")
          .order("created_at", { ascending: false })
          .abortSignal(AbortSignal.timeout(8_000)),
        db
          .from("moxera_notifications")
          .select("id,user_id,title,message,is_broadcast,read_at,created_at")
          .order("created_at", { ascending: false })
          .limit(50)
          .abortSignal(AbortSignal.timeout(8_000)),
        db
          .from("moxera_notifications")
          .select("id", { count: "exact", head: true })
          .is("read_at", null)
          .abortSignal(AbortSignal.timeout(8_000)),
      ]);
      if (revision !== loadRevision.current) return;
      setAuthBannedIds(new Set((bans.data ?? []) as string[]));
      setUsers((userResult.data || []) as User[]);
      setWithdrawals((withdrawalResult.data || []) as Withdrawal[]);
      setAdminNotifications(
        (notificationResult.data || []) as AdminNotification[],
      );
      setTotalUnreadNotifications(unreadResult.count || 0);
      const errors = [
        bans.error,
        userResult.error,
        withdrawalResult.error,
        notificationResult.error,
        unreadResult.error,
      ].filter(Boolean);
      setDataError(errors.length > 0);
      if (errors.length)
        toast.error(
          "Baadhi ya taarifa za admin hazijapakiwa. Jaribu kupakia upya; hakiki ruhusa na migrations za database ikiwa tatizo linaendelea.",
        );
    } catch {
      if (revision === loadRevision.current) {
        setDataError(true);
        toast.error("Kupakia taarifa za admin kumeshindikana. Jaribu tena.");
      }
    } finally {
      if (revision === loadRevision.current) setLoadingData(false);
    }
  }, [db]);
  useEffect(() => {
    if (!db) {
      setCheckingSession(false);
      setSessionError("Supabase haijawekwa.");
      return;
    }
    let active = true;
    let revision = 0;
    setCheckingSession(true);
    const unsubscribe = subscribeAuth((next) => {
      const attempt = ++revision;
      setSession(null);
      setCheckingSession(true);
      setSessionError("");
      void getAdminSession(next)
        .then((admin) => {
          if (!active || attempt !== revision) return;
          setSession(admin);
          if (next && !admin)
            setSessionError(
              "Akaunti hii haina ruhusa za admin. Ingia kwa akaunti ya admin.",
            );
        })
        .catch((error: unknown) => {
          if (active && attempt === revision)
            setSessionError(
              error instanceof Error
                ? error.message
                : "Imeshindikana kuthibitisha session ya admin.",
            );
        })
        .finally(() => {
          if (active && attempt === revision) setCheckingSession(false);
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [db, sessionAttempt]);
  useEffect(() => {
    const pendingLoads = loadRevision;
    if (session) void load();
    else {
      loadRevision.current++;
      setUsers([]);
      setAuthBannedIds(new Set());
      setSelectedUserIds(new Set());
      setWithdrawals([]);
      setAdminNotifications([]);
      setTotalUnreadNotifications(0);
      setLoadingData(false);
      setDataError(false);
    }
    return () => {
      pendingLoads.current++;
    };
  }, [session, load]);
 async function updateUser(
  id: string,
  patch: Record<string, any>,
  success: string,
) {
  if (!db) return;

  const status = patch["status"];
  if (status === "banned" || status === "active") {
    const { error } = await db.rpc("moxera_admin_set_auth_ban", {
      p_user_id: id,
      p_banned: status === "banned",
    });
    if (error) {
      toast.error(error.message);
      await load();
      return;
    }

    const otherPatch = { ...patch };
    delete otherPatch["status"];
    if (Object.keys(otherPatch).length) {
      const { error: profileError } = await db
        .from("moxera_users")
        .update(otherPatch)
        .eq("id", id);
      if (profileError) {
        toast.error(profileError.message);
        await load();
        return;
      }
    }
  } else {
    const { error } = await db.from("moxera_users").update(patch).eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
  }

  const { data: userRecord } = await db
    .from("moxera_users")
    .select("membership_level,status")
    .eq("id", id)
    .maybeSingle();
  await db.from("moxera_notifications").insert({
    user_id: id,
    title: "Account update",
    message: `${success} Membership: ${userRecord?.membership_level || "normal"}; status: ${userRecord?.status || "unknown"}.`,
  });
  toast.success(success);
  await load();
 }
 async function changeLevel(u:User,level:"normal"|"premium"|"vip"){await updateUser(u.id,{membership_level:level},`Account imewekwa ${level.toUpperCase()}.`)}
function confirmBan(u:User){if(!window.confirm(`Ban account ya ${u.username}? Mtumiaji hataweza kuingia.`))return;void updateUser(u.id,{status:"banned"},"User banned.")}
async function markTaxPaid(u:User){if(!db)return;if(!window.confirm("Weka TAX kama imelipwa kwa account hii?"))return;const {error}=await db.rpc("moxera_admin_mark_tax_paid",{p_user_id:u.id});if(error){toast.error(error.message);return}toast.success("TAX imewekwa kama imelipwa.");await load()}
 async function deleteSelectedUsers() {
   if (!db || !selectedUserIds.size || deletingUsers) return;
   const ids = [...selectedUserIds];
   if (ids.length > 100) {
     toast.error("Chagua account zisizozidi 100 kwa wakati mmoja.");
     return;
   }
   const names = users
     .filter((user) => selectedUserIds.has(user.id))
     .map((user) => user.username)
     .join(", ");
   if (
     !window.confirm(
       `Futa account hizi za Moxera: ${names}? Taarifa zake za malipo, withdrawals na ujumbe zinazohusiana pia zinaweza kufutwa. Hatua hii haiwezi kutenguliwa.`,
     )
   )
     return;
   setDeletingUsers(true);
   try {
     const { data, error } = await db.rpc("moxera_admin_delete_users", {
       p_user_ids: ids,
     });
     if (error) throw error;
     if (
       !Array.isArray(data) ||
       data.length !== ids.length ||
       new Set(data).size !== ids.length ||
       !ids.every((id) => data.includes(id))
     ) {
       throw new Error(
         "Jibu la kufuta halijathibitishwa. Pakia orodha upya kabla ya kujaribu tena.",
       );
     }
     setSelectedUserIds(new Set());
     toast.success(`${data.length} account zimefutwa kwenye Moxera.`);
     await load();
   } catch (error) {
     toast.error(
       `Kufuta account kumeshindikana: ${error instanceof Error ? error.message : "Hakiki ruhusa na migration ya admin deletion, kisha pakia orodha upya."}`,
     );
   } finally {
     setDeletingUsers(false);
   }
 }
 function toggleUserSelection(id:string){setSelectedUserIds(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next})}
 async function adjustBalance(u:User){const raw=window.prompt(`Ingiza kiasi cha kuongeza (+) au kupunguza (-) balance ya ${u.username}:`);if(raw===null)return;const amount=Number(raw);if(!Number.isFinite(amount)||amount===0){toast.error("Weka kiasi sahihi.");return}const remark=window.prompt("Sababu ya mabadiliko ya balance:");if(!remark?.trim())return;const {error}=await db!.rpc("moxera_admin_adjust_balance",{p_user_id:u.id,p_amount:amount,p_remark:remark.trim()});if(error)toast.error(error.message);else{toast.success("Balance imebadilishwa na kumbukumbu imehifadhiwa.");await load()}}
 async function updateWithdrawal(w:Withdrawal,status:"approved"|"rejected"|"paid"){if(!db)return;const remark=window.prompt(status==="approved"?"Remark ya approval:":status==="rejected"?"Sababu ya kukataa withdrawal:":"Remark ya malipo:",w.admin_remark||"");if(remark===null)return;const now=new Date().toISOString();const {error}=await db.from("moxera_withdrawals").update({status,admin_remark:remark,admin_note:remark,reviewed_at:now,reviewed_by:session?.user?.id,...(status==="paid"?{paid_at:now}:{})}).eq("id",w.id);if(error){toast.error(error.message);return}if(status==="rejected"){const {data:u}=await db.from("moxera_users").select("balance").eq("id",w.user_id).maybeSingle();if(u){const {error:refundError}=await db.from("moxera_users").update({balance:Number((u as any).balance||0)+Number(w.amount)}).eq("id",w.user_id);if(refundError){toast.error("Withdrawal imekataliwa lakini kurejesha balance kumeshindikana: "+refundError.message);return}}}
 await db.from("moxera_notifications").insert({user_id:w.user_id,title:status==="approved"?"Withdrawal imeidhinishwa":status==="rejected"?"Withdrawal imekataliwa":"Withdrawal imelipwa",message:`Ombi lako la TZS ${Number(w.amount).toLocaleString()} limebadilishwa kuwa ${status.toUpperCase()}.${remark?` Remark: ${remark}`:""}`});
 if(status==="paid"){
   const recipient=w.moxera_users;
   if(recipient?.phone&&recipient?.username&&session?.access_token){
    try{await sendMoxeraWithdrawalPaidSms({data:{accessToken:session.access_token,phone:recipient.phone,username:recipient.username,amount:Number(w.amount)}});toast.success("Withdrawal imelipwa na SpringTech imepokea SMS ya uthibitisho.");}
    catch(e:any){toast.warning("Withdrawal imewekwa Paid, lakini SMS haikutumwa: "+(e?.message||"Kosa la SpringTech."));}
   }else toast.warning("Withdrawal imewekwa Paid, lakini username/namba ya user haijapatikana kwa SMS.");
   const {count,error:countError}=await db.from("moxera_withdrawals").select("id",{count:"exact",head:true}).eq("user_id",w.user_id).eq("status","paid");
   if(countError)toast.warning("Imeshindikana kuhesabu withdrawals zilizolipwa: "+countError.message);
   else if((count||0)>=2){
    const {data:userLevel}=await db.from("moxera_users").select("membership_level").eq("id",w.user_id).maybeSingle();
    if(userLevel?.membership_level==="vip"){
     const {error:downgradeError}=await db.from("moxera_users").update({membership_level:"premium"}).eq("id",w.user_id);
     if(downgradeError)toast.warning("VIP downgrade kwenda Premium imeshindikana: "+downgradeError.message);
     else {await db.from("moxera_notifications").insert({user_id:w.user_id,title:"Membership imebadilika",message:"Umefanya withdrawal mbili zilizolipwa. Akaunti yako ya VIP imeshushwa kuwa Premium."});toast.info("VIP imebadilishwa kuwa Premium baada ya withdrawals mbili zilizolipwa.");}
    }
   }
 }
 toast.success("Withdrawal imeboreshwa.");await load()}
 const smsRecipients=useMemo(()=>users.filter(u=>{ if(!u.phone?.trim()) return false; if(smsGroup==="Not Active") return u.status!=="active" && u.status!=="banned"; if(smsGroup==="Premium") return u.membership_level==="premium"; if(smsGroup==="VIP") return u.membership_level==="vip"; if(smsGroup==="Active") return u.status==="active"; return false; }),[users,smsGroup]);
 const smsNumbers=useMemo(()=>smsRecipients.map(u=>u.phone.trim()).join(", "),[smsRecipients]);
 async function sendBulkSms(){
  if(!session?.access_token){toast.error("Admin session haipo. Ingia tena.");return}
  if(!smsRecipients.length){toast.error("Hakuna users wenye namba za simu kwenye kundi hili.");return}
  if(!smsMessage.trim()){toast.error("Andika ujumbe wa SMS.");return}
  if(smsRecipients.length>500){toast.error("Kundi lina users zaidi ya 500. Punguza kundi kabla ya kutuma.");return}
  if(!window.confirm(`Unataka kutuma SMS kwa ${smsRecipients.length} users wa kundi ${smsGroup}?`))return;
  setSmsBusy(true);
  try { const result=await sendMoxeraAdminSms({data:{accessToken:session.access_token,recipients:smsRecipients.map(u=>({phone:u.phone,username:u.username})),message:smsMessage.trim()}});
   if(result.failed.length){toast.warning(`SpringTech imepokea SMS ${result.sent}/${result.attempted}. Zimeshindwa: ${result.failed.length}. Hakiki SpringTech kabla ya kujaribu tena.`)}else toast.success(`SpringTech imepokea SMS kwa users ${result.sent}; kufika kwenye simu bado hakujathibitishwa.`);
  } catch(e:any){toast.error(e?.message||"Kutuma SMS kumeshindikana.")} finally{setSmsBusy(false)}
 }
 async function send(target:string|null){if(!db||!title.trim()||!message.trim()){toast.error("Weka title na message.");return}let rows:any[]=[];if(target)rows=[{user_id:target,title:title.trim(),message:message.trim(),is_broadcast:false}];else{const {data:all,error:loadError}=await db.from("moxera_users").select("id");if(loadError){toast.error(loadError.message);return}rows=(all||[]).map((u:any)=>({user_id:u.id,title:title.trim(),message:message.trim(),is_broadcast:false}))}const {error}=await db.from("moxera_notifications").insert(rows);if(error)toast.error(error.message);else{toast.success("Notification imetumwa.");setMessage("");await load()}}
 async function markNotificationRead(id:string){if(!db)return;const wasUnread=adminNotifications.some(item=>item.id===id&&!item.read_at);const readAt=new Date().toISOString();const {error}=await db.from("moxera_notifications").update({read_at:readAt}).eq("id",id).is("read_at",null);if(error){toast.error(error.message);return}setAdminNotifications(items=>items.map(item=>item.id===id?{...item,read_at:readAt}:item));if(wasUnread)setTotalUnreadNotifications(count=>Math.max(0,count-1));toast.success("Notification imewekwa kuwa imesomwa.")}
 async function markAllNotificationsRead(){if(!db||!totalUnreadNotifications)return;const readAt=new Date().toISOString();const {error}=await db.from("moxera_notifications").update({read_at:readAt}).is("read_at",null);if(error){toast.error(error.message);return}setAdminNotifications(items=>items.map(item=>item.read_at?item:{...item,read_at:readAt}));setTotalUnreadNotifications(0);toast.success("Notifications zote zisizosomwa zimewekwa kuwa zimesomwa.")}
 const visibleAdminNotifications=showReadNotifications?adminNotifications:adminNotifications.filter(item=>!item.read_at);
 const filtered=useMemo(()=>users.filter(u=>{const q=search.trim().toLowerCase();const matches=!q||u.username?.toLowerCase().includes(q)||u.phone?.toLowerCase().includes(q);if(!matches)return false;switch(tab){case"Active":return u.status==="active";case"Not Active":return u.status!=="active"&&u.status!=="banned";case"Premium":return u.membership_level==="premium";case"VIP":return u.membership_level==="vip";case"Push Zilizozuiwa":return Boolean(u.activation_blocked_at);case"Banned":return u.status==="banned";default:return true}}),[users,search,tab]);
 if(checkingSession)return <main className="flex min-h-screen items-center justify-center" role="status">Inathibitisha ruhusa za admin…</main>;
 if(!session)return <main className="flex min-h-screen items-center justify-center bg-background px-4"><form onSubmit={login} className="w-full max-w-md rounded-3xl bg-card p-6 shadow-xl"><h1 className="text-2xl font-extrabold">Moxera Admin</h1><p className="mt-1 text-sm text-muted-foreground">Ingia kwa taarifa za admin.</p><div className="mt-6 space-y-3">{sessionError&&<div role="alert" className="text-sm text-destructive"><p>{sessionError}</p><Button type="button" variant="outline" onClick={()=>setSessionAttempt(value=>value+1)}>Thibitisha tena</Button></div>}<Input type="email" placeholder="Admin email" required value={email} onChange={e=>setEmail(e.target.value)}/><Input type="password" placeholder="Password" required value={password} onChange={e=>setPassword(e.target.value)}/><Button disabled={busy} className="w-full">{busy?"Inaingia…":"Login"}</Button></div></form></main>;
 return <main className="min-h-screen bg-background p-3 sm:p-5"><div className="mx-auto max-w-7xl"><header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-extrabold">Moxera Admin Panel</h1><p className="text-sm text-muted-foreground">Users, memberships, balance, notifications na withdrawals</p></div><Button variant="outline" onClick={async()=>{const result=await db?.auth.signOut();if(result?.error){toast.error("Kutoka kumeshindikana. Jaribu tena.");return;}setSession(null);nav({to:"/"});}}>Toka</Button></header>
 <div className="mt-4 flex items-center gap-3"><Button variant="outline" disabled={loadingData} onClick={()=>void load()}>Pakia taarifa upya</Button>{loadingData&&<p role="status">Inapakia taarifa za admin…</p>}{dataError&&<p role="alert" className="text-sm text-destructive">Baadhi ya taarifa hazipatikani. Hii si orodha kamili; pakia upya kabla ya kufanya mabadiliko.</p>}</div>
 <CustomerSupportInbox adminId={session.user.id}/>
 <AdminPlanPriceSetting adminId={session.user.id} plan="activation"/>
 <AdminPlanPriceSetting adminId={session.user.id} plan="vip"/>
 <AdminPaymentProviderSetting adminId={session.user.id}/>
 <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">Notification Inbox</h2><p className="mt-1 text-sm text-muted-foreground">Zisizosomwa jumla: {totalUnreadNotifications} · Inaonyesha 50 za karibuni</p></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>setShowReadNotifications(value=>!value)}>{showReadNotifications?"Ficha zilizosomwa":"Onyesha zilizosomwa"}</Button><Button size="sm" disabled={!totalUnreadNotifications} onClick={()=>void markAllNotificationsRead()}>Mark all as read</Button></div></div><div className="mt-3 flex flex-col gap-2">{visibleAdminNotifications.length?visibleAdminNotifications.map(notification=>{const recipient=users.find(user=>user.id===notification.user_id);return <article key={notification.id} className="rounded-xl border p-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-bold">{notification.title}</p><span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{notification.read_at?"Imesomwa":"Mpya"}</span></div><p className="mt-1 text-sm leading-relaxed text-muted-foreground">{notification.message}</p><p className="mt-2 text-xs text-muted-foreground">Kwa: {recipient?.username|| (notification.is_broadcast?"Wote":"User asiyejulikana")} · {dateText(notification.created_at)}</p></div>{!notification.read_at&&<Button size="sm" variant="outline" onClick={()=>void markNotificationRead(notification.id)}>Mark as read</Button>}</div></article>}):<p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">Hakuna notifications {showReadNotifications?"za kuonyesha":"mpya zisizosomwa"}.</p>}</div></section>
 <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm"><h2 className="font-bold">Tuma SMS kupitia SpringTech</h2><p className="mt-1 text-sm text-muted-foreground">Sender ID hutumia jina lililoidhinishwa kwenye SpringTech. Tumia [username] ndani ya ujumbe ili kila user apokee SMS yenye username yake.</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><div><label className="mb-1 block text-sm font-medium">Kundi la users</label><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={smsGroup} onChange={e=>setSmsGroup(e.target.value)}><option>Not Active</option><option>Active</option><option>Premium</option><option>VIP</option></select></div><div><label className="mb-1 block text-sm font-medium">Watumiaji wenye namba: {smsRecipients.length}</label><div className="min-h-10 rounded-md border bg-muted/30 p-2 text-xs break-words">{smsNumbers||"Hakuna namba za simu"}</div></div></div><label className="mt-3 block text-sm font-medium">Ujumbe wa SMS</label><Textarea className="mt-1 min-h-28" value={smsMessage} onChange={e=>setSmsMessage(e.target.value)} placeholder="Andika ujumbe; tumia [username] kwa jina la kila user"/><div className="mt-3 flex flex-wrap items-center gap-3"><Button disabled={smsBusy||!smsRecipients.length} onClick={()=>void sendBulkSms()}>{smsBusy?"Inatuma SMS…":`Send SMS (${smsRecipients.length})`}</Button><span className="text-xs text-muted-foreground">SMS hutumwa moja moja ili kubadilisha [username] kwa kila mpokeaji.</span></div></section>
 <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm"><h2 className="font-bold">Tuma Notification</h2><div className="mt-3 grid gap-2 sm:grid-cols-2"><Input placeholder="Title" value={title} onChange={e=>setTitle(e.target.value)}/><Input placeholder="Message" value={message} onChange={e=>setMessage(e.target.value)}/></div><Button className="mt-3" onClick={()=>void send(null)}>Tuma kwa wote</Button></section>
 <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">Accounts ({filtered.length})</h2><Input className="max-w-sm" placeholder="Tafuta username au namba ya simu" value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="mt-3 flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">Zimechaguliwa: {selectedUserIds.size}</span><Button size="sm" variant="destructive" disabled={deletingUsers||!selectedUserIds.size} onClick={()=>void deleteSelectedUsers()}>{deletingUsers?"Inafuta...":"Futa zilizochaguliwa"}</Button></div><div className="mt-3 flex flex-wrap gap-2">{["Users","Active","Not Active","Premium","VIP","Push Zilizozuiwa","Banned","Withdrawal Request"].map(t=><Button key={t} variant={tab===t?"default":"outline"} size="sm" onClick={()=>setTab(t)}>{t}{t==="Withdrawal Request"?` (${withdrawals.filter(w=>w.status==="pending").length})`:t==="Push Zilizozuiwa"?` (${users.filter(u=>Boolean(u.activation_blocked_at)).length})`:t==="Banned"?` (${users.filter(u=>u.status==="banned").length})`:t==="Users"?` (${users.length})`:""}</Button>)}</div>
 {tab==="Withdrawal Request"?<div className="mt-4 space-y-3">{withdrawals.map(w=><article key={w.id} className="rounded-xl border p-3"><div className="flex flex-wrap justify-between gap-2"><div><b>{w.moxera_users?.username||w.user_id}</b><p className="text-sm text-muted-foreground">{w.moxera_users?.phone} · {w.method} · {w.account}</p><p className="text-sm">TZS {Number(w.amount).toLocaleString()} · Ada {Number(w.fee).toLocaleString()} · Net {Number(w.net_amount).toLocaleString()}</p><p className="text-xs text-muted-foreground">Requested: {dateText(w.created_at)}</p>{w.admin_remark&&<p className="text-sm">Remark: {w.admin_remark}</p>}</div><span className={`h-fit rounded-full px-2 py-1 text-xs font-bold ${w.status==="paid"?"bg-green-100 text-green-700":"bg-amber-100 text-amber-800"}`}>{w.status.toUpperCase()}</span></div>{w.status==="pending"&&<div className="mt-3 flex flex-wrap gap-2"><Button size="sm" onClick={()=>void updateWithdrawal(w,"approved")}>Approve</Button><Button size="sm" variant="destructive" onClick={()=>void updateWithdrawal(w,"rejected")}>Reject</Button></div>}{w.status==="approved"&&<Button className="mt-3" size="sm" onClick={()=>void updateWithdrawal(w,"paid")}>Mark Paid</Button>}</article>)}{!withdrawals.length&&<p className="text-sm text-muted-foreground">Hakuna withdrawal requests.</p>}</div>
 :<div className="mt-4 space-y-3">{filtered.map(u=><article key={u.id} className="rounded-xl border p-3"><div className="flex flex-wrap justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><input type="checkbox" aria-label={`Chagua account ya ${u.username}`} checked={selectedUserIds.has(u.id)} onChange={()=>toggleUserSelection(u.id)} className="mt-1 size-4 accent-primary"/><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><b>{u.username}</b><span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{(u.membership_level||"normal").toUpperCase()}</span><span className={`rounded-full px-2 py-0.5 text-xs ${u.status==="active"?"bg-green-100 text-green-700":"bg-secondary"}`}>{u.status}</span></div><p className="text-sm">{u.full_name} · {u.email}</p><p className="text-sm text-muted-foreground">Simu: {u.phone} · Balance: TZS {Number(u.balance||0).toLocaleString()}</p><p className="text-xs text-muted-foreground">Registered: {dateText(u.created_at)} · Paid: {dateText(u.paid_at)}</p><p className="text-xs text-muted-foreground">Payment: {u.payment_status} · Invites: {u.invited_count||0}</p>{u.activation_blocked_at&&<p className="text-sm font-semibold text-destructive">Akaunti imezuiwa baada ya majaribio {u.activation_push_count??4} ya malipo.</p>}</div><div className="flex flex-wrap gap-1">{u.activation_blocked_at&&<Button size="sm" variant="outline" onClick={()=>void updateUser(u.id,{activation_blocked_at:null,activation_push_count:0},"Activation lock removed.")}>Ondoa zuio</Button>}<Button size="sm" onClick={()=>void updateUser(u.id,{status:"active",deactivated_at:null},"Account activated.")}>Activate</Button><Button size="sm" variant="outline" onClick={()=>void updateUser(u.id,{status:"inactive",deactivated_at:new Date().toISOString()},"Account deactivated.")}>Deactivate</Button>{u.status==="banned"?<Button size="sm" variant="outline" onClick={()=>void updateUser(u.id,{status:"active"},"User unbanned.")}>Unban</Button>:<Button size="sm" variant="destructive" onClick={()=>confirmBan(u)}>Ban</Button>}<Button size="sm" variant="outline" onClick={()=>void send(u.id)}>Notify</Button><Button size="sm" variant="outline" onClick={()=>void adjustBalance(u)}>± Balance</Button></div></div><div className="mt-3 flex flex-wrap gap-2 border-t pt-3"><span className="self-center text-xs text-muted-foreground">Membership:</span><Button size="sm" variant="outline" onClick={()=>void changeLevel(u,"normal")}>Normal</Button><Button size="sm" variant="outline" onClick={()=>void changeLevel(u,"premium")}>Upgrade Premium</Button><Button size="sm" variant="outline" onClick={()=>void changeLevel(u,"vip")}>Upgrade VIP</Button><Button size="sm" variant="outline" onClick={()=>void markTaxPaid(u)}>Tax paid</Button></div></div></article>)}{!filtered.length&&<p className="text-sm text-muted-foreground">Hakuna user kwenye tab hii.</p>}</div>}</section></div></main>
}
