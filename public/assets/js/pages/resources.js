(function() {
    const REPO_OWNER = 'wyk-math-team';
    const REPO_NAME = 'resources';
    // 基础路径（如果你把 notes 放在 resources/ 根目录下，就留空字符串）
    const BASE_PATH = ''; // 如果放在 resources/notes/ 下，就写 'notes'

    const listEl = document.getElementById('fileList');
    const breadcrumbEl = document.getElementById('breadcrumb');
    let currentPath = BASE_PATH;

    // 工具函数：拼接 GitHub API URL
    function getApiUrl(path) {
        return `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`;
    }

    // 获取文件/文件夹的 Raw 或 CDN 链接
    function getDownloadUrl(item) {
        // 优先使用 jsDelivr CDN，加速访问；路径逐段编码
        const cleanPath = String(item.path || '').split('/').map(encodeURIComponent).join('/');
        return `https://cdn.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}/${cleanPath}`;
    }

    // 用 DOM 节点构建列表行（textContent，不用 innerHTML 拼文件名/路径）
    function makeRow(iconHtml, name, size, bold, onClick, cssText) {
        const li = document.createElement('li');
        if (cssText) li.style.cssText = cssText;
        if (onClick) { li.style.cursor = 'pointer'; li.addEventListener('click', onClick); }
        const icon = document.createElement('span');
        icon.className = 'item-icon';
        icon.innerHTML = iconHtml; // 固定图标常量，不含外部数据
        const nm = document.createElement('span');
        nm.className = 'item-name';
        if (bold) {
            const strong = document.createElement('strong');
            strong.textContent = name;
            nm.appendChild(strong);
        } else {
            nm.textContent = name;
        }
        const sz = document.createElement('span');
        sz.className = 'item-size';
        sz.textContent = size || '';
        li.append(icon, nm, sz);
        return li;
    }

    // 渲染当前目录
    async function loadDirectory(path) {
        // 显示加载状态
        listEl.innerHTML = '<li class="loading-msg"><i class="fas fa-spinner fa-spin"></i> Loading...</li>';

        // 面包屑：DOM 节点 + textContent，不把 ?path= 拼进 innerHTML
        breadcrumbEl.replaceChildren();
        const rootLink = document.createElement('span');
        rootLink.innerHTML = '<i class="fas fa-home"></i> ';
        rootLink.appendChild(document.createTextNode('Root'));
        rootLink.style.cursor = 'pointer';
        rootLink.addEventListener('click', () => window.__navigateTo(''));
        breadcrumbEl.appendChild(rootLink);
        if (path) {
            const parts = path.split('/').filter(Boolean);
            let current = '';
            parts.forEach((part, index) => {
                current += (index === 0 ? '' : '/') + part;
                const isLast = index === parts.length - 1;
                breadcrumbEl.appendChild(document.createTextNode(' / '));
                const span = document.createElement('span');
                span.textContent = part;
                if (isLast) {
                    span.style.fontWeight = '700';
                } else {
                    span.style.cursor = 'pointer';
                    span.addEventListener('click', () => window.__navigateTo(current));
                }
                breadcrumbEl.appendChild(span);
            });
        }

        try {
            const response = await fetch(getApiUrl(path));
            if (response.status === 404) {
                listEl.innerHTML = '<li class="loading-msg">Folder not found.</li>';
                return;
            }
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();

            // GitHub API 返回的是数组（如果是文件则返回对象，但这里我们只处理目录）
            if (!Array.isArray(data)) {
                window.location.href = getDownloadUrl(data);
                return;
            }

            // 排序：文件夹优先，再按名称排序
            data.sort((a, b) => {
                if (a.type === 'dir' && b.type !== 'dir') return -1;
                if (a.type !== 'dir' && b.type === 'dir') return 1;
                return String(a.name).localeCompare(String(b.name));
            });

            listEl.replaceChildren();
            // 如果当前不在根目录，添加一个“返回上级”的入口
            if (path !== BASE_PATH) {
                const parentPath = path.split('/').slice(0, -1).join('/');
                listEl.appendChild(makeRow('<i class="fas fa-level-up-alt"></i>', '..', '', false, () => window.__navigateTo(parentPath), 'color:var(--accent);'));
            }

            // 渲染文件和文件夹
            const HIDDEN_NAMES = ['script', 'static', 'tools', 'web_css', '.github'];
            data.filter(item => !HIDDEN_NAMES.includes(item.name)).forEach(item => {
                const isDir = item.type === 'dir';
                const name = String(item.name || '');
                let icon;
                if (isDir) {
                    icon = '<i class="fas fa-folder" style="color:#f0b429;"></i>';
                } else if (name.toLowerCase().endsWith('.pdf')) {
                    icon = '<i class="fas fa-file-pdf" style="color:#e74c3c;"></i>';
                } else if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name)) {
                    icon = '<i class="fas fa-file-image" style="color:#3498db;"></i>';
                } else if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) {
                    icon = '<i class="fas fa-file-archive" style="color:#8e44ad;"></i>';
                } else if (/\.(docx?|odt)$/i.test(name)) {
                    icon = '<i class="fas fa-file-word" style="color:#2b579a;"></i>';
                } else if (/\.(xlsx?|ods|csv)$/i.test(name)) {
                    icon = '<i class="fas fa-file-excel" style="color:#217346;"></i>';
                } else if (/\.(pptx?|odp)$/i.test(name)) {
                    icon = '<i class="fas fa-file-powerpoint" style="color:#d24726;"></i>';
                } else if (/\.(tex|md|txt|log)$/i.test(name)) {
                    icon = '<i class="fas fa-file-alt" style="color:#7f8c8d;"></i>';
                } else {
                    icon = '<i class="fas fa-file" style="color:#7f8c8d;"></i>';
                }
                const size = item.size ? `${(item.size / 1024).toFixed(1)} KB` : '';
                if (isDir) {
                    // 文件夹：点击进入子目录
                    listEl.appendChild(makeRow(icon, name, size, true, () => window.__navigateTo(item.path)));
                } else {
                    // 文件：点击直接打开（或下载）
                    const downloadUrl = getDownloadUrl(item);
                    listEl.appendChild(makeRow(icon, name, size, false, () => window.open(downloadUrl, '_blank', 'noopener')));
                }
            });

            if (data.length === 0) {
                listEl.innerHTML = '<li class="loading-msg">This folder is empty.</li>';
            }
        } catch (err) {
            console.error(err);
            listEl.replaceChildren();
            const li = document.createElement('li');
            li.className = 'loading-msg';
            li.style.color = 'var(--danger)';
            li.textContent = 'Failed to load directory: ' + (err && err.message ? err.message : err);
            listEl.appendChild(li);
        }
    }

    // 暴露导航函数给全局，以便 onclick 调用
    window.__navigateTo = function(path) {
        currentPath = path || BASE_PATH;
        loadDirectory(currentPath);
        // 更新浏览器 URL 历史记录（可选）
        if (history.pushState) {
            const newUrl = window.location.pathname + (path ? `?path=${encodeURIComponent(path)}` : '');
            history.pushState({ path }, '', newUrl);
        }
    };

    // 监听浏览器返回/前进按钮
    window.addEventListener('popstate', (e) => {
        const params = new URLSearchParams(window.location.search);
        const path = params.get('path') || BASE_PATH;
        loadDirectory(path);
    });

    // 启动：从 URL 参数获取路径，否则加载根目录
    (function init() {
        const params = new URLSearchParams(window.location.search);
        const startPath = params.get('path') || BASE_PATH;
        currentPath = startPath;
        loadDirectory(startPath);
    })();
})();
