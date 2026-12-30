// Dependency-free regression tests for the actual inline application functions.
// Run with: node --test tests/newcomer.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname,'../index.html'), 'utf8');
const segment = (start, end) => {
    const a = source.indexOf(start), b = source.indexOf(end,a+start.length);
    assert(a>=0 && b>a, 'Expected source anchors');
    return source.slice(a,b);
};
const marketCode = segment('        const isMarket =', '        async function renderAvailability()');
const i18nCode = segment("        let currentLang = 'en';", '        function translateText(node)');
const authCode = segment('        function authErrorMessage(error, mode)', '        async function cistyrSignOut()');
const availabilityCode = segment('        async function saveAvailability(event)', '        async function locateAvailableWorkers(button)');
function environment({url='https://www.cistyr.com/',locales=['en-US'],saved,fetcher}={}) {
    const storage = new Map(saved ? [['cistyr_country', saved]] : []);
    const nodes = new Map();
    function element(id) {
        if(!nodes.has(id)) nodes.set(id, {
            value:'', textContent:'', innerText:'', hidden:false, checked:false, disabled:false, style:{},
            classList:{toggle(){}}, replaceChildren(){}
        });
        return nodes.get(id);
    }
    const calls = [];
    const context = vm.createContext({
        URL, Intl, AbortController, setTimeout, clearTimeout,
        navigator:{language:locales[0],languages:locales},
        window:{location:{href:url}},
        history:{state:null,replaceState(_state,_title,next){context.window.location.href=String(next)}},
        localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
        document:{getElementById:element,querySelector:element,querySelectorAll:()=>[]},
        fetch:fetcher || (async()=>({ok:true,status:200,json:async()=>({country:'CA'})})),
        currentUser:null,myRole:null,availabilityViewVersion:0, availableOrigin:null,availableRows:[],
        postLat:null,postLng:null,authMode:'signup',filterShifts(){},readWorkHistory:()=>({}),
        t:x=>x,translateTree(){},requireAuth:()=>true,loadAvailableWorkers:async()=>calls.push('search'),
        showToast:(text,type)=>calls.push({text,type}),
        setAuthMode:mode=>{context.authMode=mode},
        sb:{from:table=>({
            upsert:async(payload)=>{calls.push({table,payload});return {error:null}},
            delete:()=>({eq:async()=>({error:null})})
        }),auth:{signUp:async()=>({data:{session:null},error:null}),signInWithPassword:async()=>({error:null})}}
    });
    vm.runInContext(marketCode+'\n'+availabilityCode+'\n'+authCode, context);
    return {context,storage,element,calls,run:code=>vm.runInContext(code,context)};
}
const markets=[
    [['fr-CA'],'CA'],[['pa-CA'],'CA'],[['hi-CA'],'CA'],[['zh-Hans-CA'],'CA'],[['en-CA'],'CA'],
    [['pa-IN','en-CA'],'CA'],[['hi-IN','fr-CA'],'CA'],[['zh-Hant-TW','en-CA'],'CA'],
    [['fr-FR'],'US'],[['pa-IN'],'US'],[['hi-IN'],'US'],[['zh-CN'],'US'],[['en-US'],'US']
];
for (const [locales,expected] of markets) test('locale fallback: '+locales.join(', '),()=>{
    const e=environment({locales});
    assert.equal(e.run('market'),expected);
    assert.equal(e.storage.has('cistyr_country'),false);
});
test('campaign overrides stale saved US, preserves other query parameters, manual US survives reload',()=>{
    const e=environment({url:'https://www.cistyr.com/?country=ca&utm_source=ads#available-for-work',saved:'US'});
    assert.equal(e.run('market'),'CA');
    assert.equal(e.storage.get('cistyr_country'),'CA');
    e.run("setMarket('US')");
    assert.equal(e.storage.get('cistyr_country'),'US');
    assert.equal(e.context.window.location.href,'https://www.cistyr.com/?utm_source=ads#available-for-work');
});
test('saved country takes priority and geo is not requested',async()=>{
    let calls=0;
    const e=environment({saved:'US',locales:['fr-CA'],fetcher:async()=>{calls++;throw new Error('unexpected')}});
    await e.run('detectVisitorMarket()');
    assert.equal(calls,0);
    assert.equal(e.run('market'),'US');
});
for (const locale of ['fr-FR','pa-IN','hi-IN','zh-CN','en-US']) test('Canadian IP overrides home-country locale: '+locale,async()=>{
    const e=environment({locales:[locale]});
    await e.run('detectVisitorMarket()');
    assert.equal(e.run('market'),'CA');
    assert.equal(e.storage.has('cistyr_country'),false);
    assert.equal(e.element('canada-newcomer').hidden,false);
});
test('US IP overrides Canadian locale and signed-out column is hidden',async()=>{
    const e=environment({locales:['en-CA'],fetcher:async()=>({ok:true,json:async()=>({country:'US'})})});
    await e.run('detectVisitorMarket()');
    assert.equal(e.run('market'),'US');
    assert.equal(e.element('canada-newcomer').hidden,true);
});
test('failed or unsupported IP response retains locale fallback',async()=>{
    for(const fetcher of [async()=>{throw new Error('offline')},async()=>({ok:false}),async()=>({ok:true,json:async()=>({country:'MX'})})]){
        const e=environment({locales:['pa-IN','en-CA'],fetcher});
        await e.run('detectVisitorMarket()');
        assert.equal(e.run('market'),'CA');
    }
});
test('late geolocation cannot override same-country or changed-country manual choice',async()=>{
    for(const chosen of ['US','CA']) {
        let release;
        const e=environment({fetcher:()=>new Promise(r=>{release=r})});
        const pending=e.run('detectVisitorMarket()');
        e.run('setMarket('+JSON.stringify(chosen)+')');
        release({ok:true,json:async()=>({country:chosen==='US'?'CA':'US'})});
        await pending;
        assert.equal(e.run('market'),chosen);
        assert.equal(e.storage.get('cistyr_country'),chosen);
    }
});
test('newcomer hidden when signed in or US; visible for signed-out CA',()=>{
    const e=environment({saved:'CA'});
    e.run('updateNewcomerColumn()');
    assert.equal(e.element('canada-newcomer').hidden,false);
    e.context.currentUser={id:'worker'};
    e.run('updateNewcomerColumn()');
    assert.equal(e.element('canada-newcomer').hidden,true);
    e.context.currentUser=null;
    e.run("setMarket('US')");
    assert.equal(e.element('canada-newcomer').hidden,true);
});
const postalCases=[
    ['M5V 3A8','CA','M5V 3A8'],['m5v3a8','CA','M5V 3A8'],['M5V  3A8','CA','M5V 3A8'],
    [' M5V3A8 ','CA','M5V 3A8'],['M5V\u00a03A8','CA','M5V 3A8'],['H2X 1Y4','CA','H2X 1Y4'],
    ['V6B 2W9','CA','V6B 2W9'],['K1A 0B1','CA','K1A 0B1'],['93721','US','93721'],['02108','US','02108'],
    ['Q1A 1A1'],['M5V 3D8'],['M5V3A'],['9'],['M'],['9372'],['93 721'],['M5V-3A8']
];
for(const [input,country,code] of postalCases) test('postal format: '+input,()=>{
    const e=environment();
    const result=e.run('parsePostalCode('+JSON.stringify(input)+')');
    assert.equal(result?.country,country);
    assert.equal(result?.code,code);
});
test('postal lookup uses CA FSA, not full code; US ZIP remains intact',async()=>{
    const urls=[];
    const e=environment({fetcher:async url=>{urls.push(url);return {ok:true,status:200,json:async()=>({places:[{latitude:'43.65',longitude:'-79.38'}]})}}});
    assert.equal((await e.run("zipLocation('m5v  3a8')")).code,'M5V 3A8');
    assert.equal((await e.run("zipLocation('02108')")).code,'02108');
    assert.deepEqual(urls,['https://api.zippopotam.us/ca/M5V','https://api.zippopotam.us/us/02108']);
});
test('incomplete or invalid postal input makes no lookup and never persists country',async()=>{
    let calls=0;
    const e=environment({saved:'US',fetcher:async()=>{calls++;throw Error()}});
    e.context.currentUser={id:'test-worker'};e.context.myRole='worker';
    e.element('available-name').value='Mock worker';
    e.element('available-check').checked=true;
    for(const value of ['Q','M','M5V3A','Q1A 1A1']){
        e.element('available-zip').value=value;
        await e.run('saveAvailability({preventDefault(){},submitter:{}})');
        assert.equal(e.run('market'),'US');
        assert.equal(e.storage.get('cistyr_country'),'US');
        assert.match(e.element('availability-status').textContent,/Enter a US ZIP/);
    }
    assert.equal(calls,0);
    assert.equal(e.calls.length,0);
    assert(!source.includes('oninput="detectMarket'));
});
test('valid Canadian worker save and US search set market only after lookup and canonicalize postal',async()=>{
    const e=environment({saved:'US',fetcher:async()=>({ok:true,status:200,json:async()=>({places:[{latitude:'43.65',longitude:'-79.38'}]})})});
    e.context.currentUser={id:'test-worker'};e.context.myRole='worker';
    e.element('available-name').value='Mock worker';e.element('available-check').checked=true;
    e.element('available-zip').value='m5v  3a8';
    await e.run('saveAvailability({preventDefault(){},submitter:{}})');
    assert.equal(e.element('available-zip').value,'M5V 3A8');
    assert.equal(e.storage.get('cistyr_country'),'CA');
    assert.equal(e.calls[0].payload.zip_code,'M5V 3A8');
    e.context.myRole='business';e.element('available-search-zip').value='93721';
    await e.run('searchAvailableWorkers({preventDefault(){},submitter:{}})');
    assert.equal(e.storage.get('cistyr_country'),'US');
    assert.equal(e.calls.at(-1),'search');
});
test('not-found, outage, missing and impossible coordinates reject without changing country',async()=>{
    for(const fetcher of [
        async()=>({ok:false,status:404}),
        async()=>({ok:false,status:503}),
        async()=>{throw Error('network')},
        async()=>({ok:true,status:200,json:async()=>({places:[{latitude:null,longitude:'-79'}]})}),
        async()=>({ok:true,status:200,json:async()=>({places:[{latitude:'190',longitude:'-79'}]})})
    ]){
        const e=environment({saved:'US',fetcher});
        await assert.rejects(e.run("zipLocation('M5V 3A8')"));
        assert.equal(e.storage.get('cistyr_country'),'US');
    }
});
test('account confirmation response switches submit button to sign in, not create account',async()=>{
    const e=environment({saved:'CA'});
    e.element('auth-email').value='worker@example.invalid';
    e.element('auth-password').value='test-only-password';
    e.element('signup-role').value='worker';
    e.element('signup-name').value='Mock worker';
    await e.run('cistyrSubmitAuth({preventDefault(){}})');
    assert.equal(e.context.authMode,'signin');
    assert.equal(e.element('auth-submit').textContent,'Sign in');
    assert.equal(e.calls.at(-1).text,'Account created! Check your email to confirm, then sign in.');
});
test('all feedback strings have French, Punjabi, Hindi, Simplified Chinese and Spanish translations',()=>{
    const ctx=vm.createContext({jobFaqs:[]});
    vm.runInContext(i18nCode,ctx);
    const keys=vm.runInContext('feedbackLabels.map(row=>row.split("|")[0])',ctx);
    for(const lang of ['fr','pa','hi','zh','es']){
        vm.runInContext('currentLang='+JSON.stringify(lang),ctx);
        for(const key of keys) {
            const translated=vm.runInContext('t('+JSON.stringify(key)+')',ctx);
            if (!(key==='No' && lang==='es')) assert.notEqual(translated,key, lang+': '+key);
            assert.ok(translated.trim(),lang+': '+key);
        }
        assert.notEqual(vm.runInContext("t('New to Canada?')",ctx),'New to Canada?');
        assert.notEqual(vm.runInContext("t('2 available workers nearby.')",ctx),'2 available workers nearby.');
    }
});
test('country endpoint only returns supported market codes and is non-cacheable',()=>{
    const handler=require('../api/country.js');
    for(const country of ['CA','US','IN',undefined]){
        let body;const headers={};
        const res={setHeader:(k,v)=>headers[k]=v,end:s=>body=JSON.parse(s)};
        handler({method:'GET',headers:{'x-vercel-ip-country':country}},res);
        assert.equal(res.statusCode,200);
        assert.equal(body.country,['CA','US'].includes(country)?country:null);
        assert.match(headers['Cache-Control'],/no-store/);
    }
    const res={setHeader(){},end(){}};
    handler({method:'POST',headers:{}},res);assert.equal(res.statusCode,405);
});
