const firebaseConfig = {
    apiKey: "AIzaSyAFGnXNg51y82dtNVIR5Yd_JWYK1Aty5Yw",
    authDomain: "jerixrestaurant-12a9b.firebaseapp.com",
    projectId: "jerixrestaurant-12a9b",
    storageBucket: "jerixrestaurant-12a9b.firebasestorage.app",
    messagingSenderId: "347378956164",
    appId: "1:347378956164:web:af66d148cd20b417124fd1",
    measurementId: "G-CE02CK78XQ"
};

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();

let currentCategoryFilter = 'All';
let allProductsCache = [];
let allCategoriesCache = [];
let salesChartInstance = null;
let ordersChartInstance = null;
let isReorderingCategories = false;
let hasUnsavedCategoryOrder = false;

// 1. Admin Authentication Check
auth.onAuthStateChanged((user) => {
    if (user) {
        db.collection("users").doc(user.uid).get().then((doc) => {
            if (doc.exists && doc.data().role === 'admin') {
                document.getElementById('adminContent').style.display = 'block';
                initCharts();
                loadCategoriesAndMenu();
                loadAnalyticsData();
                bindSaveCategoryOrderButton();
            } else {
                alert("Accès refusé. Réservé aux administrateurs.");
                window.location.href = 'index.html';
            }
        }).catch((error) => {
            console.error("Error verifying admin role:", error);
            window.location.href = 'index.html';
        });
    } else {
        window.location.href = 'auth.html';
    }
});

// 2. Initialize Charts
function initCharts() {
    const ctxSales = document.getElementById('salesBarChart').getContext('2d');
    salesChartInstance = new Chart(ctxSales, {
        type: 'bar',
        data: {
            labels: ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'],
            datasets: [{
                label: 'Ventes (€)',
                data: [0, 0, 0, 0, 0, 0, 0],
                backgroundColor: '#ffd700',
                borderRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { color: '#aaa' },
                    grid: { color: '#333' }
                },
                x: { ticks: { color: '#aaa' }, grid: { display: false } }
            }
        }
    });

    const ctxOrders = document.getElementById('ordersPieChart').getContext('2d');
    ordersChartInstance = new Chart(ctxOrders, {
        type: 'doughnut',
        data: {
            labels: ['Carte (Card)', 'Espèces (Cash)'],
            datasets: [{
                data: [0, 0],
                backgroundColor: ['#ffd700', '#ff4757'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: '#fff' } }
            }
        }
    });
}

// 2.5 Load Live Analytics Data from Firestore 'orders' collection (in Euros)
function loadAnalyticsData() {
    db.collection("orders").onSnapshot((snapshot) => {
        let dailySales = [0, 0, 0, 0, 0, 0, 0];
        let paymentTotals = { card: 0, cash: 0 };

        snapshot.forEach((doc) => {
            const order = doc.data();
            const rawTotal = order.totalAmount ?? order.total ?? order.amount ?? 0;
            const total = parseFloat(rawTotal) || 0;

            if (order.createdAt && typeof order.createdAt.toDate === 'function') {
                const date = order.createdAt.toDate();
                let dayIndex = date.getDay();
                dayIndex = dayIndex === 0 ? 6 : dayIndex - 1;
                dailySales[dayIndex] += total;
            }

            const method = (order.paymentMethod || order.method || '').toLowerCase();
            if (method.includes('card') || method.includes('carte')) {
                paymentTotals.card += total;
            } else if (method.includes('cash') || method.includes('especes') || method.includes('espèces')) {
                paymentTotals.cash += total;
            }
        });

        if (salesChartInstance) {
            salesChartInstance.data.datasets[0].data = dailySales.map(v => Number(v.toFixed(2)));
            salesChartInstance.update();
        }

        if (ordersChartInstance) {
            ordersChartInstance.data.datasets[0].data = [
                Number(paymentTotals.card.toFixed(2)),
                Number(paymentTotals.cash.toFixed(2))
            ];
            ordersChartInstance.update();
        }
    }, (error) => {
        console.error("Erreur lors du chargement des analytiques :", error);
    });
}

// Helper to sort categories from first (top) to last (bottom)
function sortCategoriesByOrder(categories) {
    return [...categories].sort((a, b) => {
        const orderA = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
        const orderB = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return (a.name || '').localeCompare(b.name || '', 'fr');
    });
}

function setCategoryOrderStatus(message, isError = false) {
    const statusEl = document.getElementById('categoryOrderStatus');
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.style.color = isError ? '#ff4444' : '#ffd700';
}

async function persistCategoryOrder(categoriesList, showConfirmation = false) {
    isReorderingCategories = true;
    try {
        const batch = db.batch();
        categoriesList.forEach((cat, idx) => {
            const ref = db.collection("categories").doc(cat.id);
            batch.update(ref, { order: idx });
        });
        await batch.commit();
        hasUnsavedCategoryOrder = false;
        if (showConfirmation) {
            setCategoryOrderStatus("✓ Ordre enregistré pour la page d'accueil.");
        }
    } catch (error) {
        console.error("Erreur lors de la mise à jour de l'ordre des catégories :", error);
        setCategoryOrderStatus("Erreur lors de l'enregistrement de l'ordre.", true);
        if (showConfirmation) {
            alert("Impossible d'enregistrer le nouvel ordre des catégories.");
        }
    } finally {
        isReorderingCategories = false;
    }
}

function bindSaveCategoryOrderButton() {
    const saveBtn = document.getElementById('saveCategoryOrderBtn');
    if (!saveBtn || saveBtn.dataset.bound === 'true') return;
    saveBtn.dataset.bound = 'true';

    saveBtn.addEventListener('click', async () => {
        if (allCategoriesCache.length === 0) return;
        saveBtn.disabled = true;
        setCategoryOrderStatus("Enregistrement en cours...");
        await persistCategoryOrder(allCategoriesCache, true);
        saveBtn.disabled = false;
    });
}

// 3. Load Categories and Menu Products in Real-time from Firestore
const menuTableBody = document.getElementById('menuTableBody');
const addProductForm = document.getElementById('addProductForm');

function loadCategoriesAndMenu() {
    db.collection("categories").onSnapshot((snapshot) => {
        if (isReorderingCategories || hasUnsavedCategoryOrder) return;
        const rawCategories = [];
        snapshot.forEach((doc) => {
            rawCategories.push({ id: doc.id, ...doc.data() });
        });
        allCategoriesCache = sortCategoriesByOrder(rawCategories);
        renderAdminCategories();
        renderTable();
    });

    db.collection("menu").onSnapshot((snapshot) => {
        allProductsCache = [];
        snapshot.forEach((doc) => {
            allProductsCache.push({ id: doc.id, ...doc.data() });
        });
        renderTable();
    });
}

function renderAdminCategories() {
    const tabsContainer = document.getElementById('adminCategoryTabs');
    const selectDropdown = document.getElementById('productCategory');
    const categoryList = document.getElementById('categoryList');

    if (!tabsContainer || !selectDropdown) return;

    tabsContainer.innerHTML = `<button class="tab-btn ${currentCategoryFilter === 'All' ? 'active' : ''}" onclick="filterCategory('All', this)">Tous</button>`;
    selectDropdown.innerHTML = '';
    if (categoryList) {
        categoryList.innerHTML = '';
        categoryList.style.display = 'flex';
        categoryList.style.flexDirection = 'column';
        categoryList.style.gap = '8px';
    }

    allCategoriesCache.forEach((cat, index) => {
        const btn = document.createElement('button');
        btn.className = `tab-btn ${currentCategoryFilter === cat.name ? 'active' : ''}`;
        btn.textContent = cat.name;
        btn.onclick = (e) => filterCategory(cat.name, e.target);
        tabsContainer.appendChild(btn);

        const opt = document.createElement('option');
        opt.value = cat.name;
        opt.textContent = cat.name;
        selectDropdown.appendChild(opt);

        if (categoryList) {
            const row = document.createElement('div');
            row.style.cssText = "background:#1e1e1e; border:1px solid #444; padding:8px 12px; border-radius:6px; display:flex; align-items:center; justify-content:space-between; gap:10px;";

            const leftGroup = document.createElement('div');
            leftGroup.style.cssText = "display:flex; align-items:center; gap:8px;";
            leftGroup.innerHTML = `<span style="color:#ffd700; font-weight:bold;">#${index + 1}</span><span>${cat.name}</span>`;

            const rightGroup = document.createElement('div');
            rightGroup.style.cssText = "display:flex; align-items:center; gap:6px;";

            const upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.textContent = '↑';
            upBtn.title = 'Monter';
            upBtn.disabled = index === 0;
            upBtn.style.cssText = "padding:3px 8px; cursor:pointer; background:#2c2c2c; color:#ffd700; border:1px solid #555; border-radius:4px;";
            upBtn.onclick = () => moveCategory(index, -1);

            const downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.textContent = '↓';
            downBtn.title = 'Descendre';
            downBtn.disabled = index === allCategoriesCache.length - 1;
            downBtn.style.cssText = "padding:3px 8px; cursor:pointer; background:#2c2c2c; color:#ffd700; border:1px solid #555; border-radius:4px;";
            downBtn.onclick = () => moveCategory(index, 1);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-danger';
            delBtn.textContent = 'X';
            delBtn.style.cssText = "padding:3px 8px; font-size:0.8em; cursor:pointer;";
            delBtn.onclick = () => deleteCategory(cat.id);

            rightGroup.appendChild(upBtn);
            rightGroup.appendChild(downBtn);
            rightGroup.appendChild(delBtn);

            row.appendChild(leftGroup);
            row.appendChild(rightGroup);
            categoryList.appendChild(row);
        }
    });
}

window.moveCategory = async function(index, direction) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= allCategoriesCache.length) return;

    hasUnsavedCategoryOrder = true;

    const updated = [...allCategoriesCache];
    const temp = updated[index];
    updated[index] = updated[targetIndex];
    updated[targetIndex] = temp;

    allCategoriesCache = updated.map((cat, idx) => ({ ...cat, order: idx }));
    renderAdminCategories();
    setCategoryOrderStatus("Modifications non enregistrées — cliquez sur « Enregistrer l'ordre ».");

    await persistCategoryOrder(allCategoriesCache, false);
};

window.filterCategory = function(category, btnElement) {
    currentCategoryFilter = category;
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    if (btnElement) btnElement.classList.add('active');
    renderTable();
};

function renderTable() {
    if (!menuTableBody) return;
    menuTableBody.innerHTML = "";
    const filteredProducts = currentCategoryFilter === 'All'
        ? allProductsCache
        : allProductsCache.filter(p => p.category === currentCategoryFilter);

    if (filteredProducts.length === 0) {
        menuTableBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: #888;">Aucun produit trouvé dans cette catégorie.</td></tr>`;
        return;
    }

    filteredProducts.forEach((product) => {
        let categoryOptionsHTML = '';
        allCategoriesCache.forEach(cat => {
            const selected = product.category === cat.name ? 'selected' : '';
            categoryOptionsHTML += `<option value="${cat.name}" ${selected}>${cat.name}</option>`;
        });

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <div style="display: flex; align-items: center; gap: 10px;">
                    <img src="${product.image || 'https://via.placeholder.com/45'}" class="product-thumb" alt="Preview" onerror="this.src='https://via.placeholder.com/45'">
                    <div style="flex-grow: 1; display: flex; flex-direction: column; gap: 4px;">
                        <input type="text" value="${product.name}" id="name-${product.id}" style="background:transparent; border:none; color:#fff; width:100%; font-weight:bold;">
                        <input type="hidden" value="${product.image || ''}" id="image-${product.id}">
                        <input type="file" accept="image/*" id="image-file-${product.id}" style="background:#1e1e1e; border:1px solid #444; color:#aaa; font-size:0.8em; padding:3px; width:100%;">
                    </div>
                </div>
            </td>
            <td>
                <select id="cat-${product.id}" style="background:#1e1e1e; border:1px solid #444; color:#fff; padding:4px;">
                    ${categoryOptionsHTML}
                </select>
            </td>
            <td><input type="number" step="0.01" value="${product.price}" id="price-${product.id}" style="background:transparent; border:none; color:#ffd700; width:80px; font-weight:bold;"> €</td>
            <td>
                <button class="btn btn-primary" style="padding:6px 10px; font-size:0.85em; margin-right:5px;" onclick="updateProduct('${product.id}')">Modifier</button>
                <button class="btn btn-danger" onclick="deleteProduct('${product.id}')">Supprimer</button>
            </td>
        `;
        menuTableBody.appendChild(tr);
    });
}

// Add New Category Handler
const addCategoryBtn = document.getElementById('addCategoryBtn');
if (addCategoryBtn) {
    addCategoryBtn.addEventListener('click', () => {
        const catNameInput = document.getElementById('newCategoryName');
        const catName = catNameInput.value.trim();
        if (!catName) return;

        db.collection("categories").add({
            name: catName,
            order: allCategoriesCache.length
        }).then(() => {
            catNameInput.value = '';
            alert("Catégorie ajoutée avec succès !");
        }).catch((error) => {
            console.error("Erreur lors de l'ajout de la catégorie :", error);
        });
    });
}

window.deleteCategory = function(catId) {
    if (confirm("Voulez-vous vraiment supprimer cette catégorie ?")) {
        db.collection("categories").doc(catId).delete().catch((error) => {
            console.error("Erreur lors de la suppression de la catégorie :", error);
        });
    }
};

// Upload selected image file to Firebase Storage and return its download URL
async function uploadProductImageFile(file, fallbackUrl = '') {
    if (!file) return fallbackUrl;
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileRef = storage.ref(`menu-images/${Date.now()}_${safeName}`);
    await fileRef.put(file);
    return await fileRef.getDownloadURL();
}

// Add New Product with File Upload
if (addProductForm) {
    addProductForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('productName').value.trim();
        const price = parseFloat(document.getElementById('productPrice').value);
        const category = document.getElementById('productCategory').value;
        const urlFallbackInput = document.getElementById('productImage');
        const fileInput = document.getElementById('productImageFile');
        const file = fileInput && fileInput.files ? fileInput.files[0] : null;
        const fallbackUrl = urlFallbackInput ? urlFallbackInput.value.trim() : '';

        try {
            const imageUrl = await uploadProductImageFile(file, fallbackUrl);
            await db.collection("menu").add({
                name: name,
                price: price,
                category: category,
                image: imageUrl,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            addProductForm.reset();
            alert("Produit ajouté avec succès !");
        } catch (error) {
            console.error("Erreur lors de l'ajout :", error);
            alert("Erreur lors de l'upload de l'image ou de l'ajout du produit.");
        }
    });
}

// Update Existing Product (supports uploading a new file or keeping current image)
window.updateProduct = async function(id) {
    const updatedName = document.getElementById(`name-${id}`).value.trim();
    const updatedCategory = document.getElementById(`cat-${id}`).value;
    const updatedPrice = parseFloat(document.getElementById(`price-${id}`).value);
    const existingUrlEl = document.getElementById(`image-${id}`);
    const existingUrl = existingUrlEl ? existingUrlEl.value.trim() : '';
    const fileInput = document.getElementById(`image-file-${id}`);
    const newFile = fileInput && fileInput.files ? fileInput.files[0] : null;

    try {
        const finalImageUrl = await uploadProductImageFile(newFile, existingUrl);
        await db.collection("menu").doc(id).update({
            name: updatedName,
            category: updatedCategory,
            price: updatedPrice,
            image: finalImageUrl
        });
        alert("Modifications enregistrées !");
    } catch (error) {
        console.error("Erreur lors de la mise à jour :", error);
        alert("Erreur lors de la mise à jour du produit.");
    }
};

// Delete Product
window.deleteProduct = function(id) {
    if (confirm("Voulez-vous vraiment supprimer ce produit ?")) {
        db.collection("menu").doc(id).delete().catch((error) => {
            console.error("Erreur lors de la suppression :", error);
        });
    }
};

window.resetOrdersAndPayments = async function () {
    const confirmed = confirm(
        "Voulez-vous vraiment réinitialiser toutes les commandes ainsi que les totaux Carte (€) et Espèces (€) à 0.00 € ?"
    );
    if (!confirmed) return;

    try {
        const snapshot = await db.collection("orders").get();

        if (!snapshot.empty) {
            const batchSize = 500;
            let batch = db.batch();
            let count = 0;

            for (const doc of snapshot.docs) {
                batch.delete(doc.ref);
                count++;
                if (count === batchSize) {
                    await batch.commit();
                    batch = db.batch();
                    count = 0;
                }
            }
            if (count > 0) {
                await batch.commit();
            }
        }

        if (ordersChartInstance) {
            ordersChartInstance.data.datasets[0].data = [0, 0];
            ordersChartInstance.update();
        }
        if (salesChartInstance) {
            salesChartInstance.data.datasets[0].data = [0, 0, 0, 0, 0, 0, 0];
            salesChartInstance.update();
        }

        alert("Commandes, Carte (0.00 €) et Espèces (0.00 €) réinitialisés.");
    } catch (error) {
        console.error("Erreur lors de la réinitialisation :", error);
        alert("Erreur lors de la réinitialisation : " + error.message);
    }
};