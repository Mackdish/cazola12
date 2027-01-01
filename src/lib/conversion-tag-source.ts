/**
 * The TradeMall conversion tag, served verbatim from /ct.js. Advertisers put
 * it on every page of their site:
 *
 *   <script async src="https://trademall.co.ke/ct.js"></script>
 *
 * 1. On a landing page reached from a TradeMall ad, it keeps the click id
 *    (?tmclid=…) in first-party storage on the advertiser's site (90 days).
 * 2. On a conversion page it reports the conversion, either from the tag's
 *    data-conversion attribute or from queued calls:
 *      window.tmq = window.tmq || [];
 *      tmq.push(["convert", "ca_xxxxxxxxxxxx", { value: 2500, order_id: "A-1" }]);
 *
 * No cookies for TradeMall's own domain, no fingerprinting, no third-party
 * data: only the click id that TradeMall itself put on the link.
 */
export const CONVERSION_TAG_SOURCE = String.raw`(function(){
"use strict";
var K="tmclid",api="__API_ORIGIN__",sent={};
function keep(){try{var v=new URL(location.href).searchParams.get(K);if(v&&/^k\.[\w-]+\.[\w-]+$/.test(v)&&v.length<1024){try{localStorage.setItem(K,JSON.stringify({v:v,t:Date.now()}))}catch(e){}document.cookie=K+"="+encodeURIComponent(v)+";path=/;max-age=7776000;SameSite=Lax"+(location.protocol=="https:"?";Secure":"")}}catch(e){}}
function stored(){try{var x=JSON.parse(localStorage.getItem(K)||"null");if(x&&x.v&&Date.now()-x.t<7776e6)return x.v}catch(e){}var m=document.cookie.match(/(?:^|; )tmclid=([^;]+)/);return m?decodeURIComponent(m[1]):null}
function convert(a,o){if(typeof a!="string"||!/^ca_[a-z0-9]{12}$/.test(a))return;o=o||{};var id=a+"|"+(o.order_id||"");if(sent[id])return;sent[id]=1;var k=stored(),q="a="+a+(k?"&k="+encodeURIComponent(k):"")+(o.value!=null&&o.value!==""?"&v="+encodeURIComponent(o.value):"")+(o.order_id?"&oid="+encodeURIComponent(String(o.order_id).slice(0,100)):""),u=api+"/api/public/convert?"+q;try{if(navigator.sendBeacon&&navigator.sendBeacon(u))return}catch(e){}try{new Image().src=u}catch(e){}}
function run(c){if(c&&c[0]==="convert")convert(c[1],c[2])}
keep();
var q=window.tmq=window.tmq||[];for(var i=0;i<q.length;i++)run(q[i]);q.push=function(c){run(c);return Array.prototype.push.call(q,c)};
var ss=document.querySelectorAll("script[data-conversion]");for(var j=0;j<ss.length;j++)convert(ss[j].getAttribute("data-conversion"),{value:ss[j].getAttribute("data-value"),order_id:ss[j].getAttribute("data-order-id")});
})();`;
