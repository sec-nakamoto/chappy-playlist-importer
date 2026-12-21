"""Optional Playwright regression. Serve only local files, intercept all requests."""
import pathlib
import json
import mimetypes
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
BASE = 'https://sec-nakamoto.github.io/chappy-playlist-importer/'
ID = 'a' * 22
TRACK = dict(id=ID, uri='spotify:track:'+ID, type='track', name='CULT',
             artists=[dict(name='DUSTCELL')], album=dict(name='<img src=x>'))


def check(browser, width, append, failure=None):
    change = None
    page = browser.new_page(viewport={'width': width, 'height': 900},
                            service_workers='block', permissions=['clipboard-write','clipboard-read'])
    page.set_default_timeout(30000 if failure else 12000)
    errors, writes = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE):
            file = ROOT / (url.path[len(urlsplit(BASE).path):] or 'index.html')
            if file.suffix in ('.html','.css','.js') and file.resolve().is_relative_to(ROOT):
                return r.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file)[0]+'; charset=utf-8')
        if url.hostname == 'accounts.spotify.com':
            if url.path == '/authorize':
                state = parse_qs(url.query)['state'][0]
                return r.fulfill(status=302, headers={'location':BASE+'?code=fake&state='+state})
            return r.fulfill(json=dict(access_token='fake',expires_in=3600,
                scope='playlist-read-private playlist-modify-private playlist-modify-public'))
        if url.hostname == 'api.spotify.com':
            if req.method == 'POST':
                writes.append((url.path,req.post_data_json))
                if failure and len(writes) == 2:
                    return r.fulfill(status=failure, json={})
                return r.fulfill(json=dict(id=ID,snapshot_id='s'))
            if url.path == '/v1/me':
                return r.fulfill(json={'id':'me'})
            if url.path == '/v1/me/playlists':
                return r.fulfill(json=dict(items=[dict(id=ID,owner=dict(id='me'),snapshot_id='new' if change == 'snapshot' else 's',public=False,name='test')],total=1))
            if url.path.endswith('/items'):
                items = [dict(item=TRACK)] if change == 'items' else []
                return r.fulfill(json=dict(items=items,total=len(items)))
            if url.path == '/v1/search':
                return r.fulfill(json=dict(tracks=dict(items=[TRACK],total=1)))
            if url.path == '/v1/tracks/'+ID:
                return r.fulfill(json=TRACK)
        errors.append(url.path)
        r.abort()

    page.route('**/*',route)
    page.goto(BASE)
    def layout():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    layout()
    page.screenshot(path=f'/tmp/chappy-{width}.png', full_page=True)
    raw = 'DUSTCELL - CULT\n'+TRACK['uri']+'\ninvalid'
    if failure:
        raw = '\n'.join(['DUSTCELL - CULT'] * 201)
    page.fill('#raw',raw)
    page.click('#login')
    page.wait_for_selector('#login:has-text("ログアウト")',timeout=30000)
    assert page.url == BASE and page.input_value('#raw') == raw
    assert page.evaluate('sessionStorage.length') == 0
    page.eval_on_selector('#find', "b=>b.scrollIntoView({block:'center'})")
    if append:
        page.click('#find')
    else:
        page.press('#find','Enter')
    page.wait_for_selector("#notice:has-text('照合が終了')")
    page.wait_for_selector('#rows input[type=radio]:checked')
    assert '最大5件' in page.inner_text('#review')
    if failure:
        assert page.is_disabled('#check')
        page.click('#approve')
        assert not writes
        page.select_option('#mode','existing')
        page.select_option('#lists',ID)
        page.check('#allow')
        page.click('#check')
        page.check('#ack')
        page.click('#send')
        page.wait_for_selector('#heading:has-text("登録結果")')
        assert len(writes) == 2
        results = page.locator('#results article span').all_text_contents()
        status = '失敗' if failure == 403 else '結果不明'
        assert results == ['成功']*100 + [status]*100 + ['未送信']
        assert page.is_visible('#recovery') and page.is_hidden('#send')
        assert '未登録と確認できた曲だけ' in page.inner_text('#recovery')
        assert bool(page.evaluate("sessionStorage.getItem('chappy.pending')")) == (failure == 503)
        layout()
        assert not errors, errors
        page.close()
        print('PASS partial', failure)
        return
    first = page.locator('#rows article').first
    first.locator('input').first.fill('DUSTCELL - Other')
    assert not first.locator('input[type=radio]').count()
    first.get_by_text('再検索',exact=True).click()
    first.locator('input[type=radio]').check()
    assert page.input_value('#raw') == raw
    page.locator('#rows input[type=radio]').last.check()
    assert not page.locator('img').count()
    page.select_option('#auto','free')
    assert page.locator('#rows input:checked').count() == 2
    assert '手動選択済み 2' in page.inner_text('#stats')
    layout()
    if append:
        page.select_option('#mode','existing')
        page.select_option('#lists',ID)
    else:
        page.fill('#name','test')
    if append:
        for scenario in ['snapshot', 'items']:
            page.click('#check')
            page.wait_for_selector('#summary')
            page.wait_for_selector('#ack:enabled')
            page.check('#ack')
            change = scenario
            page.click('#send')
            page.wait_for_selector('#notice:has-text("登録先が変更")')
            assert not writes
            change = None
            page.click('#back')
            page.wait_for_selector('#review')
    page.click('#check')
    page.wait_for_selector('#summary')
    assert 'me' in page.inner_text('#recipient')
    layout()
    assert '重複除外' in page.inner_text('#results')
    assert page.is_disabled('#send')
    page.check('#ack')
    page.eval_on_selector('#send','b=>{b.click();b.click()}')
    page.wait_for_selector('#heading:has-text("登録結果")')
    assert len(writes)==(1 if append else 2)
    assert writes[-1]==('/v1/playlists/'+ID+'/items',{'uris':[TRACK['uri']]})
    assert '成功' in page.inner_text('#results')
    assert page.is_hidden('#consent')
    page.click('#copy')
    page.wait_for_selector('#notice:has-text("コピーしました")')
    assert '成功' in page.evaluate('navigator.clipboard.readText()')
    layout()
    assert not errors,errors
    page.close()
    print('PASS',width,'append' if append else 'new')


def accounts(browser):
    context = browser.new_context(service_workers='block')
    writes, errors, searches = [], [], []
    ids = {user: user*22 for user in ('A', 'B')}
    identity = {}
    mismatch = False

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE):
            file = ROOT / (url.path[len(urlsplit(BASE).path):] or 'index.html')
            if file.suffix in ('.html','.css','.js') and file.resolve().is_relative_to(ROOT):
                return r.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file)[0]+'; charset=utf-8')
        if url.hostname == 'accounts.spotify.com':
            if url.path == '/authorize':
                state = parse_qs(url.query)['state'][0]
                callback = BASE+'?code=mock&state='+state
                return r.fulfill(content_type='text/html', body='<script>location.replace('+json.dumps(callback)+')</script>')
            return r.fulfill(json=dict(access_token=identity[req.frame.page],expires_in=3600,
                scope='playlist-read-private playlist-modify-private playlist-modify-public'))
        if url.hostname == 'api.spotify.com':
            user = req.headers.get('authorization','').removeprefix('Bearer ')
            if user == 'guest' and url.path == '/v1/me':
                return r.fulfill(status=403,body='User not registered in the Developer Dashboard')
            if user in ids:
                if req.method == 'POST':
                    writes.append((user,url.path))
                    return r.fulfill(json=dict(id=ids[user],snapshot_id='added'))
                if url.path == '/v1/me':
                    if mismatch:
                        return r.fulfill(json=dict(id='changed'))
                    return r.fulfill(json=dict(id=user,display_name='User '+user))
                if url.path == '/v1/me/playlists':
                    return r.fulfill(json=dict(items=[
                        dict(id=pid,owner=dict(id=key),public=False,name='List '+key)
                        for key,pid in ids.items()],total=2))
                if url.path == '/v1/search':
                    searches.append(user)
                    single = dict(TRACK, duration_ms=185999, id='b'*22, uri='spotify:track:'+'b'*22,
                                  album=dict(name='CULT',album_type='single'))
                    return r.fulfill(json=dict(tracks=dict(items=[TRACK,single],total=2)))
        errors.append(url.path)
        r.abort()

    context.route('**/*',route)

    def login(page,user):
        identity[page] = user
        page.click('#login')
        page.wait_for_selector('#login:has-text("ログアウト")',timeout=30000)
        assert page.inner_text('#account') == 'User '+user

    def review(page,user):
        page.fill('#raw','DUSTCELL - CULT')
        page.click('#find')
        page.wait_for_selector('#notice:has-text("照合が終了")')
        assert page.input_value('#auto') == 'recommended'
        assert 'CULT ・ CULT' in page.locator('#rows label:has(input:checked)').inner_text()
        assert '3:05' in page.locator('#rows label:has(input:checked)').inner_text()
        assert '3:05' not in page.locator('#rows label:has(input:not(:checked))').inner_text()
        assert 'シングル優先' in page.inner_text('#rows')
        page.click('#approve')
        page.select_option('#auto','strict')
        assert not page.locator('#rows input:checked').count()
        assert '手動確認が必要 1' in page.inner_text('#stats')
        page.select_option('#auto','recommended')
        assert page.is_disabled('#check')
        page.click('#approve')
        page.select_option('#mode','existing')
        page.wait_for_selector('#lists option[value="'+ids[user]+'"]',state='attached')
        assert page.locator('#lists option').all_text_contents() == ['プレイリストを選択','List '+user+' ・ 非公開']
        page.select_option('#mode','new')
        page.fill('#name','Playlist '+user)
        page.click('#check')
        page.wait_for_selector('#summary')
        assert 'User '+user in page.inner_text('#recipient')
        page.check('#ack')

    tabs = []
    for key in ids:
        page = context.new_page()
        page.set_default_timeout(12000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(BASE)
        login(page,key)
        tabs.append(page)
    for key,page in zip(ids,tabs):
        review(page,key)
        page.click('#send')
        page.wait_for_selector('#heading:has-text("登録結果")')
        assert writes[-2:] == [(key,'/v1/me/playlists'),(key,'/v1/playlists/'+ids[key]+'/items')]
    assert searches == ['A','B']
    first,second = tabs
    with first.expect_navigation(wait_until="load"):
        first.click("#login")
    first.wait_for_selector('#login:has-text("Spotify に接続")')
    assert not first.inner_text('#account') and not first.input_value('#raw')
    assert second.inner_text('#account') == 'User B'
    login(first,'B')
    assert 'User A' not in first.text_content('body') and not first.input_value('#name')
    review(first,'B')
    mismatch = True
    first.click('#send')
    first.wait_for_selector('#notice:has-text("再接続")')
    mismatch = False
    login(first,'A')
    assert not first.input_value('#raw') and not first.input_value('#name')
    guest = context.new_page()
    guest.goto(BASE)
    identity[guest] = 'guest'
    guest.click('#login')
    guest.wait_for_selector('#notice:has-text("アプリ管理者")')
    assert not guest.inner_text('#account') and guest.inner_text('#login') == 'Spotify に接続'
    assert len(writes)==4 and not errors,errors
    context.close()
    print('PASS accounts and mode changes')


with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium')
    check(browser,1280,False)
    check(browser,360,True)
    check(browser,360,True,403)
    check(browser,1280,True,503)
    accounts(browser)
    browser.close()
