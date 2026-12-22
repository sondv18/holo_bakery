// SPDX-License-Identifier: GPL-3.0-or-later
// Nội dung các tour của HOLO Bakery. Chỉ là dữ liệu: câu tiếng Việt gốc (dịch ở ../i18n.ts) + tên data-tour.
// Thêm tour mới: viết một TourDef, thêm vào TOURS, gắn data-tour="..." vào JSX của màn tương ứng,
// thêm bản dịch tiếng Anh vào ../i18n.en.ts. onboarding.test.ts tự kiểm tra selector có trong mã nguồn.
import type { ChecklistItemDef, JourneyDef, TourDef } from '../types.ts';

const welcome: TourDef = {
  id: 'welcome',
  title: 'Chào mừng đến HOLO Bakery',
  screen: 'Bắt đầu',
  summary: 'Làm quen menu, nút trợ giúp và cách xem lại hướng dẫn.',
  // Trang Hướng dẫn: vai trò nào cũng vào được (tổng quan chỉ dành cho người có quyền xem báo cáo)
  routes: ['/guide'],
  steps: [
    {
      title: 'Chào mừng đến HOLO Bakery',
      body: 'Hướng dẫn sẽ đi lần lượt qua các màn bạn được dùng, theo thứ tự công việc trong tiệm. Bấm Tiếp để xem, Bỏ qua để dừng; mở lại và tiếp tục bất cứ lúc nào ở mục Hướng dẫn.',
    },
    {
      target: ['nav-main', 'nav-mobile-menu'],
      title: 'Menu chính',
      body: 'Các màn của tiệm: bán hàng, đơn đặt bánh, sản xuất, bánh bán sẵn, nguyên liệu, ca, báo cáo, danh mục bánh... Bạn chỉ thấy các màn mà tài khoản được phép dùng.',
      side: 'right',
    },
    {
      target: 'onb-help',
      title: 'Cần trợ giúp?',
      body: 'Nút ❓ ở góc màn hình mở hướng dẫn từ màn đang xem đến hết, hoặc chỉ màn đó. Trang Hướng dẫn trong menu cho xem lại toàn bộ hoặc tiếp tục từ chỗ dừng.',
      side: 'left',
    },
  ],
};

const dashboard: TourDef = {
  id: 'dashboard',
  title: 'Tổng quan',
  screen: 'Tổng quan',
  summary: 'Việc cần làm để bắt đầu, doanh thu, bánh cần giao và việc cần để ý hôm nay.',
  routes: ['/dashboard'],
  perms: ['report.view'],
  steps: [
    {
      target: 'onb-checklist',
      route: '/dashboard',
      optional: true,
      title: 'Việc cần làm để bắt đầu',
      body: 'Danh sách 6 việc tự đánh dấu khi bạn làm xong (tính từ dữ liệu của tiệm). Bấm một việc để được hướng dẫn từng bước.',
      side: 'bottom',
    },
    {
      target: 'dash-stats',
      route: '/dashboard',
      title: 'Số liệu hôm nay',
      body: 'Doanh thu đã thu, số đơn quầy, số đơn đặt phải giao hôm nay (và số đơn trễ), số lệnh đang làm và đơn còn chờ khách duyệt mẫu.',
      side: 'bottom',
    },
    {
      target: 'dash-bakery',
      optional: true,
      title: 'Giờ nhận bánh và việc cần để ý',
      body: 'Các đơn sắp tới giờ nhận, lô bánh sắp hết hạn, nguyên liệu dưới mức tối thiểu. Bấm vào để mở màn tương ứng.',
      side: 'top',
    },
    {
      target: 'dash-charts',
      optional: true,
      title: 'Theo giờ và bán chạy',
      body: 'Biết giờ nào đông khách và bánh nào bán chạy để lên mẻ bán sẵn cho vừa.',
      side: 'top',
    },
  ],
};

const shop: TourDef = {
  id: 'shop',
  title: 'Thông tin tiệm',
  screen: 'Cài đặt tiệm',
  summary: 'Tên, địa chỉ, tài khoản nhận chuyển khoản, cọc đơn đặt, hình thức phục vụ.',
  routes: ['/settings'],
  perms: ['settings.manage'],
  steps: [
    {
      target: 'settings-shop',
      route: '/settings',
      title: 'Thông tin tiệm',
      body: 'Điền tên tiệm, địa chỉ, số điện thoại. Các thông tin này in trên hóa đơn, phiếu đặt bánh và màn gọi số.',
      side: 'bottom',
    },
    {
      target: 'settings-bank',
      title: 'Tài khoản nhận chuyển khoản',
      body: 'Nhập mã ngân hàng, số tài khoản và tên chủ tài khoản để màn thanh toán tự hiện mã VietQR đúng số tiền.',
      side: 'bottom',
    },
    {
      target: 'settings-modes',
      title: 'Hình thức phục vụ',
      body: 'Bật các hình thức tiệm dùng: tại bàn, tại quầy, tự nhận, mang về. Tại quầy mặc định thu tiền trước.',
      side: 'top',
    },
    {
      target: 'settings-bakery',
      title: 'Đơn đặt bánh',
      body: 'Tỷ lệ cọc mặc định, và có bắt buộc đủ cọc, khách duyệt mẫu rồi mới bắt đầu làm hay không.',
      side: 'top',
    },
    {
      target: 'settings-save',
      title: 'Lưu thay đổi',
      body: 'Bấm Lưu thay đổi sau khi sửa. Việc này trong danh sách tự đánh dấu xong khi tiệm đã có số điện thoại hoặc địa chỉ.',
      side: 'bottom',
    },
  ],
};

const menu: TourDef = {
  id: 'menu',
  title: 'Danh mục bánh',
  screen: 'Danh mục bánh',
  summary: 'Nhóm bánh, bánh có size, nhóm tùy chọn vị / cốt / nhân, bán sẵn theo lô hay nhận đặt.',
  routes: ['/menu'],
  perms: ['menu.manage'],
  steps: [
    {
      target: 'menu-tabs',
      route: '/menu',
      title: 'Bánh, nhóm tùy chọn, nhóm bánh',
      body: 'Tạo nhóm trước (Bánh kem, Bánh mì, Đồ uống...), rồi nhóm tùy chọn dùng chung (Vị, Cốt bánh, Nhân), sau cùng là bánh.',
      side: 'bottom',
    },
    {
      target: 'menu-add',
      route: '/menu',
      title: 'Thêm bánh',
      body: 'Mỗi bánh có giá, size (16 cm, 20 cm...) và các nhóm tùy chọn. Trong khung Tiệm bánh: bật Bán sẵn theo lô (có hạn dùng) hoặc Nhận đặt trước (đặt trước tối thiểu bao nhiêu giờ, có trang trí), ghi thành phần dễ gây dị ứng.',
      side: 'left',
    },
  ],
};

const venue: TourDef = {
  id: 'venue',
  title: 'Khu vực và bàn',
  screen: 'Khu vực & bàn',
  summary: 'Khai báo khu vực (tầng, sân vườn) và bàn để phục vụ tại bàn.',
  routes: ['/venue'],
  perms: ['venue.manage'],
  steps: [
    {
      target: 'venue-tabs',
      route: '/venue',
      title: 'Khu vực và bàn',
      body: 'Tiệm có chỗ ngồi thì thêm khu vực (Tầng 1, Sân vườn...) rồi thêm bàn. Tiệm chỉ bán mang đi thì bỏ qua.',
      side: 'bottom',
    },
    {
      target: 'venue-add-area',
      optional: true,
      title: 'Thêm khu vực',
      body: 'Bấm để thêm khu vực mới. Bàn tạm không dùng thì khóa lại thay vì xóa.',
      side: 'left',
    },
  ],
};

const shift: TourDef = {
  id: 'shift',
  title: 'Ca và đối soát',
  screen: 'Ca & đối soát',
  summary: 'Mở ca với tiền đầu ca, xác nhận QR / chuyển khoản, đóng ca và đối soát tiền mặt.',
  routes: ['/shift'],
  perms: ['shift.manage'],
  steps: [
    {
      target: 'shift-open',
      route: '/shift',
      optional: true,
      title: 'Mở ca',
      body: 'Đầu ca nhập tiền mặt đang có trong két rồi bấm "Mở ca". Mọi khoản thu trong ca được cộng vào ca này.',
      side: 'bottom',
    },
    {
      target: 'shift-current',
      route: '/shift',
      optional: true,
      title: 'Trong ca và đóng ca',
      body: 'Xem tiền mặt đầu ca, đã thu (gồm tiền cọc, tiền thu khi giao bánh đặt), đã hoàn. Cuối ca đếm tiền trong két, nhập số đếm được rồi đóng ca: phần mềm tính chênh lệch.',
      side: 'bottom',
    },
    {
      target: 'shift-history',
      route: '/shift',
      title: 'Các ca trước',
      body: 'Lịch sử các ca đã đóng, ai mở, ai đóng, chênh lệch bao nhiêu.',
      side: 'top',
    },
  ],
};

const pos: TourDef = {
  id: 'pos',
  title: 'Bán hàng tại quầy',
  screen: 'Bán hàng',
  summary: 'Bán bánh có sẵn và đồ uống: chọn bánh, size, tùy chọn; thu tiền ngay.',
  routes: ['/pos'],
  perms: ['order.create'],
  steps: [
    {
      target: 'pos-menu',
      route: '/pos',
      title: 'Chọn bánh',
      body: 'Bấm một bánh để chọn size, tùy chọn và số lượng. Bánh bán sẵn theo lô hiện số còn lại; hết lô còn hạn thì không bán được. Lọc theo nhóm hoặc gõ tên để tìm.',
      side: 'right',
    },
    {
      target: 'pos-modes',
      title: 'Hình thức phục vụ',
      body: 'Tại quầy, tự nhận hoặc mang về. Nhập tên khách hay số thẻ để gọi khi đồ xong.',
      side: 'bottom',
    },
    {
      target: 'pos-cart',
      title: 'Đơn đang chọn',
      body: 'Hai bánh khác size hoặc khác tùy chọn là hai dòng riêng. Bấm một dòng để sửa, dùng +/- để đổi số lượng.',
      side: 'left',
    },
    {
      target: 'pos-submit',
      title: 'Thu tiền',
      body: 'Nút thu tiền mở màn thanh toán (tiền mặt, chuyển khoản, VietQR, thẻ). Bánh bán sẵn được trừ vào lô gần hết hạn trước. Chưa chắc thì Lưu nháp.',
      side: 'top',
    },
    {
      target: 'pos-open-orders',
      optional: true, // chỉ hiện khi có đơn đang dở
      title: 'Đơn đang dở',
      body: 'Đơn đã gửi nhưng chưa trả tiền hoặc chưa giao hiện ở đây. Bấm vào đơn để thu tiếp, sửa hoặc in lại.',
      side: 'top',
    },
    {
      target: 'pos-to-map',
      optional: true,
      title: 'Khách ngồi bàn',
      body: 'Khách ngồi lại tiệm thì mở bàn ở Sơ đồ bàn để gọi theo bàn và thanh toán khi khách về.',
      side: 'bottom',
    },
  ],
};

const tableMap: TourDef = {
  id: 'table-map',
  title: 'Sơ đồ bàn',
  screen: 'Sơ đồ bàn',
  summary: 'Mở bàn, gọi theo bàn, xem bàn đang có khách, chờ dọn.',
  routes: ['/map'],
  perms: ['table.view'],
  steps: [
    {
      target: 'map-legend',
      route: '/map',
      title: 'Trạng thái bàn',
      body: 'Màu cho biết bàn trống, có khách, đã trả tiền hay chờ dọn.',
      side: 'bottom',
    },
    {
      target: 'map-tables',
      optional: true,
      title: 'Bấm vào bàn',
      body: 'Bàn trống: mở bàn, nhập số khách rồi gọi. Bàn có khách: gọi thêm, chuyển hoặc gộp bàn, tách đơn trả riêng, thanh toán.',
      side: 'top',
    },
  ],
};

const kitchen: TourDef = {
  id: 'kitchen',
  title: 'Quầy chuẩn bị',
  screen: 'Quầy chuẩn bị',
  summary: 'Đồ uống và món làm ngay theo đơn quầy: xem theo đơn, theo bàn, theo món; bấm xong từng món.',
  routes: ['/kitchen'],
  perms: ['prep.view'],
  steps: [
    {
      target: 'kitchen-views',
      route: '/kitchen',
      title: 'Ba cách xem',
      body: 'Theo đơn (làm theo thứ tự khách gọi), theo bàn, hoặc theo món (gộp cùng món để làm một lượt). Bánh đặt theo mẫu không ở đây mà ở màn Sản xuất.',
      side: 'bottom',
    },
    {
      target: 'kitchen-station',
      title: 'Lọc theo quầy',
      body: 'Chọn quầy nước, quầy bánh hay bếp để mỗi người chỉ thấy phần của mình. Đơn chờ lâu có viền đỏ.',
      side: 'left',
    },
  ],
};

const serving: TourDef = {
  id: 'serving',
  title: 'Ra đồ và gọi số',
  screen: 'Ra đồ & gọi số',
  summary: 'Giao đồ đã làm xong, mở màn gọi số trên TV, in lại tem.',
  routes: ['/serving'],
  perms: ['serve.confirm'],
  steps: [
    {
      target: 'serving-tv',
      route: '/serving',
      title: 'Màn gọi số trên TV',
      body: 'Mở trên TV hoặc màn hình phụ: hiện số đang làm và số mời nhận đồ, có chuông báo. Khách tự đến quầy khi thấy số của mình.',
      side: 'left',
    },
    {
      title: 'Giao đồ cho khách',
      body: 'Đồ làm xong hiện ở màn này theo từng đơn. Bấm Đã giao khi đưa cho khách hoặc mang ra bàn; số của khách tự rời màn gọi số.',
    },
  ],
};

const reports: TourDef = {
  id: 'reports',
  title: 'Báo cáo',
  screen: 'Báo cáo',
  summary: 'Sản lượng, đơn trễ, giá vốn và lãi, hao hụt; doanh thu tại quầy; xuất Excel.',
  routes: ['/reports'],
  perms: ['report.view'],
  steps: [
    {
      target: 'reports-range',
      route: '/reports',
      title: 'Khoảng ngày',
      body: 'Chọn từ ngày, đến ngày để xem doanh thu của ngày, tuần hoặc tháng.',
      side: 'bottom',
    },
    {
      // luôn có khi số liệu tải xong (không đặt optional: bước có điều kiện được đếm theo lúc mở tour)
      target: 'reports-bakery',
      title: 'Tiệm bánh',
      body: 'Doanh thu và lãi gộp đơn đặt đã giao, lãi bánh bán sẵn theo giá vốn từng lô, hao hụt, sản lượng theo bánh và danh sách đơn trễ. Tab Bán tại quầy cho doanh thu theo phương thức, ngày, giờ.',
      side: 'bottom',
    },
    {
      target: 'reports-export',
      title: 'Xuất Excel',
      body: 'Tải báo cáo về máy để gửi kế toán hoặc lưu trữ.',
      side: 'left',
    },
  ],
};

const ingredients: TourDef = {
  id: 'ingredients',
  title: 'Nguyên liệu và định mức',
  screen: 'Nguyên liệu',
  summary: 'Tồn kho nguyên liệu, nhập kho, hao hụt, kiểm kê; định mức cho từng bánh và size.',
  routes: ['/ingredients'],
  perms: ['stock.manage'],
  steps: [
    {
      target: 'ing-list',
      route: '/ingredients',
      title: 'Tồn kho nguyên liệu',
      body: 'Mỗi nguyên liệu có tồn, giá vốn bình quân, cảnh báo khi dưới mức tối thiểu. Nhập kho theo giá mua; hao hụt và kiểm kê bắt buộc ghi lý do.',
      side: 'top',
    },
    {
      target: 'ing-new',
      optional: true,
      title: 'Thêm nguyên liệu',
      body: 'Khai báo bột, đường, bơ, kem... với đơn vị tính (kg, lít, quả). Tab Định mức ghi lượng nguyên liệu cho 1 cái bánh.',
      side: 'left',
    },
  ],
};

const orders: TourDef = {
  id: 'orders',
  title: 'Lịch sử đơn',
  screen: 'Lịch sử đơn',
  summary: 'Tra lại đơn bán tại quầy theo ngày, hình thức, trạng thái, thanh toán; mở đơn để thu tiếp, hủy, in lại; xuất Excel.',
  routes: ['/orders'],
  perms: ['order.create'],
  steps: [
    {
      target: 'orders-filters',
      route: '/orders',
      title: 'Lọc đơn bán',
      body: 'Mặc định là đơn hôm nay. Đổi khoảng ngày, lọc tại quầy hay mang về, đơn đã hủy, đơn chưa thu đủ, hoặc gõ mã đơn, ghi chú để tìm.',
      side: 'bottom',
    },
    {
      target: 'orders-list',
      optional: true,
      title: 'Danh sách đơn',
      body: 'Mỗi dòng có số gọi khách, giờ bán, số bánh, tổng tiền, trạng thái và người bán. Phía trên trang ghi số đơn và tổng tiền các đơn không bị hủy.',
      side: 'top',
    },
    {
      target: 'orders-list',
      optional: true,
      title: 'Mở một đơn',
      body: 'Bấm vào đơn để thu tiếp phần còn thiếu, tách đơn trả riêng, in lại tem hộp, xem hóa đơn hoặc hủy đơn có ghi lý do. Đơn đã thu tiền khi hủy sẽ hiện số tiền cần hoàn.',
      side: 'top',
    },
    {
      target: 'orders-export',
      title: 'Xuất Excel',
      body: 'Tải danh sách đơn đang lọc ra file Excel để đối chiếu với sổ quỹ hoặc gửi kế toán.',
      side: 'left',
    },
  ],
};

const cakes: TourDef = {
  id: 'cakes',
  title: 'Đơn đặt bánh',
  screen: 'Đơn đặt bánh',
  summary: 'Danh sách đơn đặt theo ngày nhận, trạng thái, đơn trễ; nhận đơn mới; xuất Excel.',
  routes: ['/cakes'],
  perms: ['cake.view'],
  steps: [
    {
      target: 'cake-filters',
      route: '/cakes',
      title: 'Lọc đơn',
      body: 'Lọc theo ngày nhận bánh, trạng thái (đang mở, trễ, chờ giao...) hoặc gõ tên, số điện thoại, mã đơn.',
      side: 'bottom',
    },
    {
      target: 'cake-list',
      optional: true,
      title: 'Đơn đặt',
      body: 'Mỗi dòng có giờ nhận, bánh, tiền đã thu và còn lại. Bấm vào đơn để duyệt mẫu, thu cọc, theo dõi sản xuất, giao bánh hoặc hủy.',
      side: 'top',
    },
    {
      target: 'cake-new',
      optional: true,
      title: 'Nhận đơn đặt',
      body: 'Nhận đơn tại quầy hay qua điện thoại, tin nhắn: ghi khách, giờ nhận, bánh, chữ trang trí, ảnh mẫu, dị ứng khách khai báo và tiền cọc.',
      side: 'left',
    },
  ],
};

const cakeForm: TourDef = {
  id: 'cake-form',
  title: 'Nhận đơn đặt bánh',
  screen: 'Nhận đơn đặt',
  summary: 'Khách và giờ nhận, bánh và mẫu, tiền cọc.',
  routes: ['/cakes/new'],
  perms: ['cake.create'],
  steps: [
    {
      target: 'cake-customer',
      route: '/cakes/new',
      title: 'Khách và giờ nhận',
      body: 'Giờ nhận theo giờ của máy. Bánh có thời gian đặt trước tối thiểu thì không nhận giờ quá sát. Dị ứng ghi đúng lời khách; tiệm không tự suy đoán.',
      side: 'bottom',
    },
    {
      target: 'cake-lines',
      title: 'Bánh và mẫu',
      body: 'Chọn bánh, size, vị; ghi chữ trang trí, mô tả mẫu và thêm ảnh mẫu khách gửi. Một đơn có thể có nhiều bánh.',
      side: 'top',
    },
    {
      target: 'cake-money',
      title: 'Tiền cọc',
      body: 'Để trống thì cọc theo tỷ lệ trong Cài đặt. Giảm giá phải ghi lý do và cần quyền.',
      side: 'top',
    },
    {
      target: 'cake-save',
      title: 'Nhận đơn',
      body: 'Đủ cọc và khách đã duyệt mẫu thì phần mềm tự lập lệnh sản xuất cho ngày nhận bánh.',
      side: 'top',
    },
  ],
};

const production: TourDef = {
  id: 'production',
  title: 'Sản xuất',
  screen: 'Sản xuất',
  summary: 'Lệnh sản xuất đi qua nướng, trang trí, kiểm tra, đóng gói; kế hoạch nguyên liệu; mẻ bán sẵn.',
  routes: ['/production'],
  perms: ['production.view'],
  steps: [
    {
      target: 'prod-tabs',
      route: '/production',
      title: 'Đang làm, kế hoạch, đã xong',
      body: 'Đang làm là bảng theo công đoạn. Kế hoạch nguyên liệu cộng định mức của các lệnh chưa nướng trong ngày và báo thiếu gì.',
      side: 'bottom',
    },
    {
      target: 'prod-board',
      optional: true,
      title: 'Bảng công đoạn',
      body: 'Bấm một lệnh để chuyển công đoạn. Bắt đầu nướng thì tự xuất nguyên liệu theo định mức. Kiểm tra không đạt thì làm lại; mẻ bán sẵn xong thành lô có hạn dùng, bánh đặt xong thì đơn chuyển sang chờ giao.',
      side: 'top',
    },
    {
      target: 'prod-new',
      optional: true,
      title: 'Lập mẻ bán sẵn',
      body: 'Lên mẻ bánh bán sẵn theo số lượng và ngày làm. Lệnh theo đơn đặt thì tự sinh, không cần lập tay.',
      side: 'left',
    },
  ],
};

const lots: TourDef = {
  id: 'lots',
  title: 'Bánh bán sẵn theo lô',
  screen: 'Bánh bán sẵn',
  summary: 'Tồn từng lô và hạn dùng, hủy bánh hỏng / quá hạn, tồn cuối ngày.',
  routes: ['/lots'],
  perms: ['production.view'],
  steps: [
    {
      target: 'lot-list',
      route: '/lots',
      title: 'Lô đang còn',
      body: 'Lô xếp theo hạn dùng. Lô sắp hết hạn tô vàng, quá hạn tô đỏ và không bán được nữa: bấm Hủy bánh, ghi lý do để tính hao hụt.',
      side: 'top',
    },
    {
      title: 'Tồn cuối ngày',
      body: 'Tab Tồn cuối ngày: đầu ngày cộng làm ra trừ bán trừ hủy bằng cuối ngày, kèm số bánh còn mà đã quá hạn.',
    },
  ],
};

export const TOURS: TourDef[] = [welcome, dashboard, shop, menu, ingredients, venue, shift, pos, orders, cakes, cakeForm, production, lots, tableMap, kitchen, serving, reports];

/**
 * Hành trình đầy đủ theo thứ tự công việc của tiệm: chuẩn bị (thông tin, danh mục, nguyên liệu, bàn) → mở ca →
 * bán tại quầy → tra lịch sử đơn → nhận đơn đặt → sản xuất → bánh bán sẵn → phục vụ → báo cáo. Màn người dùng không có quyền
 * thì tự bỏ qua (vd. giao hàng: Bắt đầu → Đơn đặt bánh).
 */
export const FULL_JOURNEY: JourneyDef = {
  id: 'journey-full',
  title: 'Hướng dẫn đầy đủ',
  summary: 'Đi lần lượt qua các màn của tiệm, từ chuẩn bị danh mục, nguyên liệu, mở ca tới bán hàng, nhận đơn đặt, sản xuất, bánh bán sẵn và xem báo cáo.',
  tourIds: ['welcome', 'dashboard', 'shop', 'menu', 'ingredients', 'venue', 'shift', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'kitchen', 'serving', 'reports'],
  autoStartRoles: ['owner'],
};
export const JOURNEYS: JourneyDef[] = [FULL_JOURNEY];

/** Checklist người mới (chỉ hiện cho chủ tiệm, xem CHECKLIST_PERM). */
export const CHECKLIST: ChecklistItemDef[] = [
  { id: 'shop-info', title: 'Điền thông tin tiệm', tourId: 'shop', fact: 'shopInfo' },
  { id: 'menu', title: 'Tạo danh mục bánh', tourId: 'menu', fact: 'hasMenuItem' },
  { id: 'recipes', title: 'Khai báo nguyên liệu và định mức', tourId: 'ingredients', fact: 'hasRecipe' },
  { id: 'shift', title: 'Mở ca đầu tiên', tourId: 'shift', fact: 'hasShift' },
  { id: 'first-order', title: 'Bán và thu tiền đơn đầu tiên', tourId: 'pos', fact: 'hasPaidOrder' },
  { id: 'reports', title: 'Xem báo cáo', tourId: 'reports', events: ['visit:/reports'] },
];

/** Quyền cần có để thấy checklist người mới (chủ tiệm). */
export const CHECKLIST_PERM = 'settings.manage';
